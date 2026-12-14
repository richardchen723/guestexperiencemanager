"""A bounded inbound scan. The scheduler has no messaging or model client."""
import base64
from datetime import timedelta
import logging
from pathlib import Path
import re
import time

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from .models import Activity, OwnerInquiry, utcnow
from .service import SalesService
from . import agent, validation as v

FEED = "https://www.enchantedhavens.com/api/internal/owner-sales"
HOME = Path("/opt/hostaway-messages/owner-sales-pilot")


def fetch(since):
    from cryptography.hazmat.primitives.serialization import load_pem_private_key
    import requests
    signer = load_pem_private_key((HOME / "reader.key").read_bytes(), password=None)
    after = 0
    events = []
    for _ in range(50):
        at = str(int(time.time()*1000))
        signed = "\n".join(("eh-owner-feed-v1", at, str(after), str(since))).encode()
        r = requests.post(FEED, headers={
            "x-eh-time":at, "x-eh-after":str(after), "x-eh-since":str(since),
            "x-eh-proof":base64.b64encode(signer.sign(signed)).decode(),
        }, timeout=(5, 15), allow_redirects=False)
        if r.status_code != 200 or len(r.content)>5_000_000:
            raise RuntimeError("Owner feed unavailable")
        rows = r.json()["rows"]
        if not isinstance(rows, list) or len(rows)>100:
            raise RuntimeError("Invalid owner feed")
        for row in rows:
            if int(row["rowid"]) <= after:
                raise RuntimeError("Invalid page order")
            after = int(row["rowid"])
            events.append(row)
        if len(rows)<100:
            return events
    raise RuntimeError("Batch limit reached. Review source volume.")


def normalize(row):
    msg = (row.get("note") or "").strip()
    home = row.get("property_address") or row.get("town")
    context = " · ".join(str(x) for x in (
        row.get("plan") if row.get("plan") != "unsure" else "",
        row.get("hosting"), f"{row['bedrooms']} bedrooms" if row.get("bedrooms") else None) if x)
    event = dict(channel="Website", external_id=row["reference"], received_at=row["created_at"],
                 name=row["name"], email=row["email"], phone=row.get("phone"), home=home,
                 delivery=row.get("delivery") or "unknown",
                 message="\n".join(x for x in (msg, context) if x) or "Rental estimate requested")
    reason = None
    if re.search(r"^EH (?:QA Test Owner|Website Test)\b",row["name"],re.I):
        reason = "Website test"
    elif (re.fullmatch(r"\d{7,}", row.get("phone") or "") and re.fullmatch(r"[A-Za-z]{3,16}",home or "")
          and re.fullmatch(r"\d{7,}",msg)):
        reason = "Possible spam"
    return event, reason


def last_run(db):
    return db.scalar(select(Activity).where(Activity.kind=="agent_daily_scan")
                     .order_by(Activity.id.desc()).limit(1))


def scan(service, events):
    s = service
    s.lock_key("sales-mutations")
    counts = {"added":0, "held":0, "existing":0, "invalid":0, "read":len(events)}
    invalid = []
    for raw in events:
        try:
            event, hold = normalize(raw)
            result = agent.ingest(s, event)
        except (KeyError, TypeError, v.SalesError):
            counts["invalid"] += 1
            invalid.append(str(raw.get("rowid", "unknown"))[:20])
            continue
        if result["duplicate"]:
            counts["existing"] += 1
        elif hold:
            item = s.db.get(OwnerInquiry, result["id"])
            item.state = "held"
            item.reviewed_by = "rule:" + hold
            counts["held"] += 1
        else:
            counts["added"] += 1
    s.db.flush()
    counts["pending"] = s.db.query(OwnerInquiry).filter_by(state="pending").count()
    board = agent.board(s, HOME/"review" if (HOME/"review"/"review.json").exists() else None)
    counts["unanswered"] = sum(r["rank"]==0 for r in board["rows"])
    counts["stalled"] = sum("Stalled" in r["flags"] for r in board["rows"])
    counts["overdue"] = sum("Overdue" in r["flags"] for r in board["rows"])
    counts["skipped_rows"] = invalid[:25]
    s.log(None, "agent_daily_scan", changes=counts)
    return counts


def main():
    from dotenv import dotenv_values
    engine = create_engine(dotenv_values("/opt/hostaway-messages/.env")["DATABASE_URL"],
                           hide_parameters=True)
    now = utcnow()
    with Session(engine) as db:
        prior = last_run(db)
        since = 0 if not prior or prior.changes.get("invalid") else int(
            (prior.occurred_at-timedelta(hours=48)).timestamp()*1000)
    rows = fetch(since)
    with Session(engine) as db, db.begin():
        s = SalesService(db, actor="system:owner-feed", actor_name="Sales agent",
                         users={}, now=now)
        counts = scan(s,rows)
    print("Owner sales scan", {k:v for k,v in counts.items() if k!="skipped_rows"})
    if counts["invalid"]:
        raise SystemExit(2)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        logging.error("Owner sales scan failed (%s). Review the source locally.",type(exc).__name__)
        raise SystemExit(1)
