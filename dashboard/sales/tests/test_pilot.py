"""Regression tests for scheduled intake and restricted production access."""
from datetime import timedelta
from .conftest import NOW
from .test_api import app, client
from dashboard.sales import agent, agent_daily
from dashboard.sales.models import Notice, Deal, Activity


def example(**values):
    data = dict(reference="real", rowid=1, name="Jesse Example", email="test@example.invalid",
                phone="1234567890", created_at=NOW.isoformat(), property_address="Lakeview",
                note="Interested in listing a home", delivery="sent")
    return dict(data, **values)


def test_scan_held_and_pending(service):
    s = service
    s.actor = "system:owner-feed"
    rows = [example(), example(reference="test", name="EH QA Test Owner"),
            example(reference="spam", note="999999999")]
    first = agent_daily.scan(s, rows)
    assert first["added"] == 1 and first["held"] == 2 and not first["invalid"]
    assert agent_daily.scan(s, rows)["existing"] == 3
    assert not s.db.query(Deal).count() and not s.db.query(Notice).count()
    assert s.db.query(Activity).count() == 2
    board = agent.board(s)
    assert not board["health"]["stale"] and board["actor"] is None
    assert [r["state"] for r in board["inbox"]].count("pending") == 1
    assert sum(bool(r.get("draft")) for r in board["inbox"]) == 1
    s.now += timedelta(hours=27)
    assert agent.board(s)["health"]["stale"]


def test_hold_no_draft_for_stop_request(service):
    agent_daily.scan(service,[example(note="Do not contact me")])
    assert agent.board(service)["inbox"][0]["draft"] is None


def test_pilot_admin_cannot_approve(app, factory, monkeypatch):
    monkeypatch.setitem(app.config, "EH_SALES_AGENT", True)
    monkeypatch.setitem(app.config, "EH_AGENT_OWNER_ONLY", True)
    monkeypatch.setitem(app.config, "EH_AGENT_REVIEW_PATH", None)
    c = client(app)
    assert c.get("/sales/api/agent").json["manager"] is False
    assert c.get("/sales/api/agent").json["scheduled"] is True
    assert c.get("/sales/agent").status_code == 200
    assert app.test_client().get("/sales/api/agent").status_code == 401


def test_manager_overview(app, factory, monkeypatch):
    from .test_api import post
    monkeypatch.setitem(app.config, 'EH_SALES_AGENT', True)
    c = client(app)
    lead = post(c, 'leads', dict(owner_name="Example homeowner", lead_status="contacted")).json
    response = c.get('/sales/api/agent/overview')
    assert response.status_code == 200
    row = response.json["rows"][0]
    assert row["id"] == lead["id"] and row["status"] == "contacted"
    assert "draft" not in row and "estimate" not in row and "inbox" not in response.json
    assert app.test_client().get('/sales/api/agent/overview').status_code == 401
    assert client(app, 'denied').get('/sales/api/agent/overview').status_code == 403
    monkeypatch.setitem(app.config, 'EH_SALES_AGENT', False)
    assert c.get('/sales/api/agent/overview').status_code == 404


def test_supporting_task_keeps_its_own_assignee(service):
    from .conftest import lead, run
    initial = lead(service)
    d = run(service, "task_action", initial["id"], version=initial["version"],
            title="Look up local care", kind="research", assigned_user_id=2, action="create",
            due_at="2026-10-28T14:00:00Z")
    first = service.listing({})["deals"][0]
    assert first["assigned_user_id"] == 1
    assert first["primary_task"]["assigned_user_id"] == 1
    assert first["next_task"]["assigned_user_id"] == 2
    item = agent.board(service, overview=True)["rows"][0]
    assert item["seller"] == 1
    assert len(item["open_tasks"]) == 2
    assert item["open_tasks"][0]["id"] == first["next_task"]["id"]
    assert all(task["overdue"] for task in item["open_tasks"])
