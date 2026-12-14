"""Reconcile approved local exports without account tokens, fetching URLs or contacting owners."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3

from . import agent, validation as v


def website(path):
    """Read only the owner table and team delivery for the EH website's D1 SQLite schema."""
    with closing(sqlite3.connect(Path(path).resolve().as_uri()+"?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA trusted_schema=OFF")
        db.row_factory = sqlite3.Row
        for r in db.execute("""
          SELECT i.reference, i.created_at, i.name, i.email, i.phone, i.property_address,
                 i.town, i.note, i.plan, i.bedrooms, i.hosting, d.state
          FROM owner_inquiries i LEFT JOIN inquiry_delivery d
          ON i.reference=d.reference AND d.audience='team' ORDER BY i.created_at, i.reference
        """):
            context = " · ".join(str(x) for x in (r["plan"], r["hosting"],
                                 f"{r['bedrooms']} bedrooms" if r["bedrooms"] else None) if x)
            yield dict(external_id=r["reference"], channel="Website", received_at=r["created_at"],
                       name=r["name"], email=r["email"], phone=r["phone"],
                       home=r["property_address"] or r["town"], delivery=r["state"] or "unknown",
                       message="\n".join(x for x in (r["note"], context) if x) or "Rental estimate requested")


def messages(path):
    with Path(path).open(encoding="utf8") as stream:
        for line in stream:
            if line.strip():
                yield json.loads(line)


def reconcile(s, sources):
    s.require_manager()
    summary = {}
    for name, read in sources.items():
        count = dict(added=0, existing=0)
        try:
            for n, event in enumerate(read(), start=1):
                if n > 2000:
                    raise v.SalesError("Split the export into batches of 2,000 or fewer inquiries.")
                result = agent.ingest(s, event)
                count["existing" if result["duplicate"] else "added"] += 1
        except (OSError, sqlite3.Error, UnicodeError, json.JSONDecodeError):
            raise v.SalesError(f"Cannot read the {name} export. No changes saved.", 422) from None
        except v.SalesError as exc:
            raise v.SalesError(f"{name}, record {n}. {exc} No changes saved.", exc.status) from None
        summary[name] = count
    if not sources:
        raise v.SalesError("No sources have been configured.")
    s.log(None, "inquiry_scan", changes=summary)
    return summary
