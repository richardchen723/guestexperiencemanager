"""Sales agent regression suite. Uses Sales' locked-down disposable QA fixture."""
import sqlite3
from datetime import timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select
from dashboard.sales import agent, agent_sources, estimates, validation as v
from dashboard.sales.models import Activity, Deal, OwnerEstimate, OwnerInquiry
from .conftest import lead, run, NOW
from .test_api import app, client, post

EVENT = dict(channel="Website", external_id="ex1", received_at=(NOW-timedelta(hours=5)).isoformat(),
             name="Alex Bennett", email="alex@example.invalid", home="West cottage",
             message="Can we keep the first week of the summer?", delivery="failed")
INPUTS = dict(plan="Luxe", home="Example", evidence="Seasonal rate comparison", owner_nights=30, booked=250,
              adr="618.02", cleaning_collected="15833.35", platform_fees=22144, cleaning_paid="18233.35",
              supplies=0, other=2400, fee_percent=20, basis="net_receipts")


def test_fee_reconciliation():
    packet = estimates.calculate(INPUTS)
    assert packet["lodging"] == "154505.00" and packet["net"] == "97922.13"
    assert packet["fee"] == "29638.87" and packet["basis_amount"] == "148194.35"
    assert packet["terms"] in packet["proposal"] and "$97,922.13" in packet["proposal"]
    alternate = estimates.calculate(dict(INPUTS, basis="lodging", exception="Compare old example"))
    assert alternate["fee"] == "30901.00"
    assert "lodging only" in alternate["terms"]
    essential = estimates.calculate(dict(INPUTS, plan="Essential", fee_percent=10, supplies=450))
    assert essential["fee"] == "14819.44" and essential["net"] == "112291.56"


@pytest.mark.parametrize("change", [
    dict(supplies=10), dict(other=None), dict(fee_percent=17), dict(basis="lodging"),
    dict(booked=340), dict(booked=True), dict(currency="MYR"), dict(evidence=""),
    dict(adr="NaN"), dict(adr="-5"), dict(platform_fees=500000), dict(other="3.122")
])
def test_invalid_estimate(change):
    with pytest.raises(v.SalesError):
        estimates.calculate(dict(INPUTS, **change))


def test_dedup_review_and_new_inbound(service):
    s = service
    item = agent.ingest(s, EVENT)
    copy = agent.ingest(s, dict(EVENT, channel="Email", website_reference="ex1", external_id="mail-id"))
    assert item["id"] == copy["id"] and copy["duplicate"]
    with pytest.raises(v.SalesError):
        agent.ingest(s, dict(EVENT, message="Changed"))
    board = agent.board(s)
    assert len(board["inbox"]) == 1 and not board["rows"]
    assert board["inbox"][0]["flags"] == ["Team notification failed"]
    with pytest.raises(v.SalesError):
        agent.review(s, item["id"], {"version": 1, "action": "hold"})
    review = agent.review(s, item["id"], dict(version=2, action="create", seller=1, title="Confirm dates",
                                             due_local="2026-10-29T09:00"))
    d = s.deal(review["deal_id"])
    assert s.primary(d).assigned_user_id == 1
    first = agent.board(s)["rows"][0]
    assert first["rank"] == 0 and first["latest"] == EVENT["message"]
    agent.follow_up(s, d, dict(version=d.version, seller=1, title="Confirm calendar",
                              blocker="Owner dates", due_local="2026-10-30T09:00"))
    assert agent.board(s)["rows"][0]["rank"] == 0
    agent.confirm_reply(s, d, dict(version=d.version, channel="Email", evidence="Reviewed dates · thread 13",
                                  message_id=first["message_id"]))
    assert agent.board(s)["rows"][0]["rank"] == 6 and s.primary(d).title == "Confirm calendar"
    assert not list(s.db.scalars(select(Activity).filter_by(direction="outbound")))
    again = agent.ingest(s, dict(EVENT, external_id="new", received_at=NOW.isoformat(), message="And August?"))
    match = agent.board(s)["inbox"][0]["matches"][0]
    with pytest.raises(v.SalesError):
        agent.review(s, again["id"], dict(version=1, action="create", seller=1))
    agent.review(s, again["id"], dict(version=1, action="link", deal_id=d.id, deal_version=match["version"]))
    assert len(list(s.db.scalars(select(Deal)))) == 1
    assert agent.board(s)["rows"][0]["rank"] == 0


def test_suppression_and_access(service):
    s = service
    d = lead(s)
    s.actor = "user:2"
    s.manager = False
    with pytest.raises(v.SalesError) as denied:
        agent.active(s, d["id"], d["version"])
    assert denied.value.status == 403
    s.actor = "user:1"
    d = run(s, "permission", d["id"], version=d["version"], contact_id=d["contacts"][0]["id"],
            channel="email", status="opted_out", basis="Stop")
    assert agent.board(s)["rows"][0]["flags"] == ["Contact on hold"]
    run(s, "update_lead_status", d["id"], version=d["version"], lead_status="closed_lost")
    assert not agent.board(s)["rows"]


def test_website_and_message_exports(service, tmp_path):
    path = tmp_path / "owners.sqlite"
    with sqlite3.connect(path) as db:
        db.executescript("""
          CREATE TABLE owner_inquiries(reference, created_at, name, email, phone, property_address,
                                       town, note, plan, bedrooms, hosting);
          CREATE TABLE inquiry_delivery(reference, audience, state);
          INSERT INTO owner_inquiries VALUES ('web', '2026-10-27T10:03:00Z','Demo','owner@example.invalid',
              NULL, NULL, 'Sample town', 'Help me host', 'Luxe', 3, 'New');
          INSERT INTO inquiry_delivery VALUES ('web','team','failed'), ('web','guest','sent');
        """)
    export = tmp_path / "inquiries.jsonl"
    export.write_text('{"name":"broken"}')
    sources = {"Website":lambda:agent_sources.website(path), "Inbox":lambda:agent_sources.messages(export)}
    with pytest.raises(v.SalesError), service.db.begin_nested():
        agent_sources.reconcile(service, sources)
    assert not service.db.scalar(select(OwnerInquiry.id))
    del sources["Inbox"]
    assert agent_sources.reconcile(service, sources)["Website"]["added"] == 1
    assert agent_sources.reconcile(service, sources)["Website"]["existing"] == 1
    row = service.db.scalar(select(OwnerInquiry))
    assert row.delivery == "failed" and "3 bedrooms" in row.payload["message"]


def test_agent_auth_approval_and_stale_versions(app, factory, monkeypatch):
    seller = client(app, "sales")
    manager = client(app)
    assert seller.get("/sales/agent").status_code == 404
    monkeypatch.setitem(app.config, "EH_SALES_AGENT", True)
    assert client(app,"denied").get("/sales/api/agent").status_code == 403
    assert seller.get("/sales/agent").status_code == 200
    assert post(seller,"agent/check",{}).status_code == 403
    assert post(seller,"agent/calculate",INPUTS,headers={}).status_code == 403
    assert seller.post("/sales/api/agent/calculate",json=INPUTS,headers={"X-CSRF-Token":"qa-csrf"}).json["fee"]=="29638.87"
    d = post(seller,"leads",{"title":"Example","assigned_user_id":app.qa_users["sales"]}).json
    base = f"agent/leads/{d['id']}/"
    command = dict(version=d["version"],inputs=INPUTS,command_id=str(uuid4()))
    assert post(seller, base+"prepare", command).json["number"] == 1
    assert post(seller, base+"prepare", command).json["replayed"]
    def latest():
        return manager.get("/sales/api/agent").json["rows"][0]
    url = f"/sales/agent/owners/{d['id']}/proposal/1"
    draft = seller.get(url)
    assert draft.status_code == 200 and b"Draft" in draft.data and b"$97,922.13" in draft.data
    assert INPUTS["evidence"].encode() not in draft.data
    approval = dict(version=latest()["version"],number=1)
    assert post(seller,base+"approve",approval).status_code==403
    assert post(manager,base+"approve",approval).status_code==200
    assert latest()["estimate"]["approved"]
    assert b"Draft" not in seller.get(url).data
    assert post(seller,base+"prepare",dict(version=latest()["version"],inputs=dict(INPUTS,adr=550))).json["number"]==2
    assert post(manager,base+"approve",approval).status_code==409
    assert post(manager,base+"approve",dict(version=latest()["version"],number=1)).status_code==409
    assert not latest()["estimate"]["approved"]
    assert seller.get(url).status_code == 409
    with factory() as db:
        assert db.scalar(select(OwnerEstimate).filter_by(number=1)).packet["fee"]=="29638.87"


def test_inbox_hold_and_agent_key(app, factory, monkeypatch):
    from dashboard.auth.api_keys import create_api_key
    monkeypatch.setitem(app.config, "EH_SALES_AGENT", True)
    key = create_api_key("Test ingest",app.qa_users["admin"],["sales:intake", "sales:read"])
    headers={"X-API-Key":key}
    api=app.test_client()
    result=post(api,"intake",{"owner_inquiry":EVENT},headers=headers)
    assert result.json["state"]=="pending"
    assert api.get("/sales/api/agent", headers=headers).status_code==403
    path="agent/inquiries/"+str(result.json["id"])
    assert post(api,path,dict(version=1,action="hold"),headers=headers).status_code==403
    user=client(app, "sales")
    assert post(user,path,dict(version=1,action="hold")).json["state"]=="held"
    assert post(user,path,dict(version=2,action="restore")).json["state"]=="pending"
