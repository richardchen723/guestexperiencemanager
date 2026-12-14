"""Private preview fixtures contain fictional data only."""
import json
import pytest
from dashboard.sales.snapshot import forecast, reconcile_alerts, read_sources
from scripts.sales_snapshot import refresh
from .test_api import app, client, post


@pytest.fixture
def directory(tmp_path):
    folder = tmp_path / "sources"
    folder.mkdir()
    (folder/"leads.csv").write_text("owner_name,email,salesperson,lead_status\nAlex,do-not-render@example.invalid,Sam,Contacted\n")
    files = {
        "mail":{"msg":{"at":"2026-12-11T09:20:00Z","url":"https://mail.google.com/mail/u/0/#all/fake",
                       "quote":"</script><b>Untrusted</b>"}},
        "review":{"checked_at":"2026-12-14T05:00:00Z","inbox":[],
                  "contacts":[{"name":"Alex", "id":1, "priority":1,"label":"Home","origin":"Email",
                               "history":[["msg","Review"]],"emailKey":"msg","tasks":[]}],
                  "proposal":{"id":1,"source":"msg","rate":20}},
        "forecast":{"inventory":[[n,1,1,200,1,100,1,300,n-4,600] for n in (31,28,31,30,31,30,31,31,30,31,30,31)],
                    "money":[[60000,2000,4000,2000,1000,11600,43400] for _ in range(12)]},
        "alerts":[["A","ref1","pattern","2026-12-12"],["B","ref1","pattern","2026-12-12"],
                  ["A",None,"test","2026-12-11"],["A",None,"review","2026-12-11"]]
    }
    for name, contents in files.items():
        (folder/(name+".json")).write_text(json.dumps(contents))
    return tmp_path


def test_reconciliation_and_refresh(directory):
    assert refresh(directory)
    output = directory/"EH-Sales-Agent.html"
    assert output.stat().st_mode & 0o077 == 0
    page = output.read_text()
    assert "do-not-render" not in page and "</script><b>Untrusted" not in page
    assert "fetch(" not in page and "connect-src 'none'" in page
    assert not refresh(directory)
    data = read_sources(directory/"sources")
    assert data["alerts"]["distinct"] == 2 and data["alerts"]["duplicates"] == 1
    assert data["alerts"]["flagged"] == 1 and data["alerts"]["tests"] == 1
    assert data["packet"]["current"]["fee"] == 139200
    assert data["packet"]["alternative"]["fee"] == 144000
    path = directory/"sources/leads.csv"
    path.write_text(path.read_text().replace("Contacted","Closed/Lost"))
    assert refresh(directory)
    data = read_sources(directory/"sources")
    assert data["packet"] is None and data["rows"][0]["closed"]
    assert not data["rows"][0]["tasks"]


def test_duplicate_names_and_bad_source_fail_closed(directory):
    path = directory/"sources/leads.csv"
    path.write_text(path.read_text()+"Alex,other@example.invalid,Pat,New\n")
    rows = read_sources(directory/"sources")["rows"]
    assert len(rows)==2 and not any(r.get("crm") for r in rows)
    assert refresh(directory)
    old = (directory/"EH-Sales-Agent.html").read_bytes()
    path.write_text(path.read_text().replace("Alex,other","Other,other"))
    f = directory/"sources/mail.json"
    f.write_text(f.read_text().replace("mail.google.com","unverified.example"))
    with pytest.raises(ValueError):
        refresh(directory)
    assert (directory/"EH-Sales-Agent.html").read_bytes() == old


def test_forecast_checks_and_missing_references(directory):
    f = json.loads((directory/"sources/forecast.json").read_text())
    f["inventory"][0][6]+=1
    with pytest.raises(ValueError):
        forecast(f, {"rate":20})
    assert reconcile_alerts([["A",None,"pattern","2026-12-01"]]*2)["review"]==2


def test_review_is_management_only(app, factory, monkeypatch, directory):
    monkeypatch.setitem(app.config, "EH_SALES_AGENT", True)
    path="/sales/agent/review"
    assert client(app).get(path).status_code==404
    monkeypatch.setitem(app.config,"EH_AGENT_REVIEW_PATH",str(directory/"sources"))
    assert client(app,"sales").get(path).status_code==403
    admin=client(app)
    lead=post(admin,"leads",{"title":"Fresh CRM owner","assigned_user_id":app.qa_users["sales"]})
    assert lead.status_code==200
    review=admin.get(path)
    assert b"Fresh CRM owner" in review.data and b"Alex" not in review.data
    assert review.status_code==200 and b"read-only" in review.data.lower()
    assert b"do-not-render" not in review.data
    assert review.headers["Cache-Control"]=="private, no-store"
    assert client(app).post(path).status_code==405
