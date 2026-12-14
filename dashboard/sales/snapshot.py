"""Read-only adapter for Sales CSV, reviewed thread evidence and owner form receipts.

No writes to Sales or sending APIs. Private data stays outside source control.
"""
import csv
import json
from collections import Counter, defaultdict
from datetime import datetime
from decimal import Decimal
from urllib.parse import urlsplit

from .estimates import financials


def reconcile_alerts(alerts):
    """A mailbox copy is not a second inquiry. Ambiguous records stay in review."""
    refs = defaultdict(list)
    totals = Counter()
    buckets = Counter()
    for n, (account, ref, tag, day) in enumerate(alerts):
        totals[account] += 1
        if tag == "test":
            buckets["tests"] += 1
            continue
        refs[ref or ("no-ref", n)].append((account, tag))
    for ref, copies in refs.items():
        same = len({entry[1] for entry in copies}) == 1
        if isinstance(ref, str) and same and copies[0][1] == "pattern":
            buckets["pattern"] += 1
        else:
            buckets["review"] += 1
        if len({c[0] for c in copies}) > 1:
            buckets["mirrored"] += 1
    return dict(total=len(alerts), tests=buckets["tests"], distinct=len(refs),
                mirrored=buckets["mirrored"], flagged=buckets["pattern"], review=buckets["review"],
                duplicates=len(alerts)-buckets["tests"]-len(refs),
                last=max((a[3] for a in alerts), default=None))


def forecast(f, config):
    """Keep the source's separate and joint bookings and integer cents intact."""
    inventory, money = f["inventory"], f["money"]
    if len(inventory) != 12 or len(money) != 12:
        raise ValueError("Expected twelve months.")
    rate = Decimal(str(config["rate"]))
    if not 0 < rate <= 100:
        raise ValueError("Invalid management percentage.")
    for days, amounts in zip(inventory, money):
        if len(days) != 10 or len(amounts) != 7 or any(type(i) is not int for i in days+amounts):
            raise ValueError("Use integer source units and USD cents.")
        if min(days+amounts[:-1]) < 0 or sum(days[n] for n in (1,2,4,6,8)) != days[0]:
            raise ValueError("Overlapping or missing inventory nights.")
        if sum(days[n]*days[n+1] for n in (2,4,6)) != days[9] or days[9]*100 != amounts[0]:
            raise ValueError("Monthly lodging does not match inventory.")
        if sum(amounts[:2])-sum(amounts[2:6]) != amounts[6]:
            raise ValueError("Monthly net does not reconcile.")
    totals = [sum(col) for col in zip(*money)]
    nights = [sum(col) for col in zip(*inventory)]
    if nights[0] != 365:
        raise ValueError("Check the forecast calendar.")
    lodging, cleaning, platforms, paid, other = (Decimal(x)/100 for x in totals[:5])

    def scenario(basis):
        _, base, _, fee, net = financials(lodging, cleaning, platforms, paid, 0, other, rate, basis)
        return {"base":int(base*100), "fee":int(fee*100), "net":int(net*100)}

    current, alternative = scenario("net_receipts"), scenario("lodging")
    if [current["fee"], current["net"]] != totals[-2:]:
        raise ValueError("The forecast and the configured fee basis differ. Review before displaying.")
    return {**config, "months":money, "inventory":inventory, "totals":totals, "nights":nights,
            "current":current, "alternative":alternative}


def crm_records(service):
    """Use Cotton Candy's existing session for the manager page, without an export."""
    from sqlalchemy import select
    from .caller import caller_status
    from .models import Deal, Task
    from .validation import LEAD_STATUSES

    service.require_manager()
    def seller(uid):
        return service.users.get(uid, {}).get("name", "Unassigned")

    tasks = defaultdict(list)
    for t in service.db.scalars(select(Task).filter_by(status="open").order_by(Task.due_at)):
        tasks[t.deal_id].append([t.title, t.due_at.isoformat(), seller(t.assigned_user_id)])
    result = []
    for deal in service.db.scalars(select(Deal).filter_by(is_test=False).order_by(Deal.id)):
        label = LEAD_STATUSES.get(caller_status(deal), deal.outcome.title())
        if deal.outcome != "open":
            label = deal.outcome.title()
        result.append(dict(owner_name=deal.title, salesperson=seller(deal.assigned_user_id),
                           lead_status=label, tasks=tasks[deal.id], identity=deal.id))
    return result


def read_sources(folder, service=None):
    def read(name):
        return json.loads((folder / (name+".json")).read_text(encoding="utf-8"))

    review, mail = read("review"), read("mail")
    stamp = datetime.fromisoformat(review["checked_at"].replace("Z", "+00:00"))
    if not stamp.tzinfo:
        raise ValueError("Snapshot timestamp needs a timezone.")

    def evidence(entry):
        msg = mail[entry]
        url = urlsplit(msg["url"])
        if url.scheme != "https" or url.netloc != "mail.google.com" or not url.path.startswith("/mail/"):
            raise ValueError("Unsupported message source.")
        if not datetime.fromisoformat(msg["at"].replace("Z", "+00:00")).tzinfo:
            raise ValueError("Message timestamp needs a timezone.")
        return {"at":msg["at"], "url":msg["url"]}

    def enrich(item):
        row = dict(item)
        row["history"] = [{**evidence(k), "summary":description} for k,description in item["history"]]
        if "emailKey" in row:
            k = row["emailKey"]
            row["quote"] = {**evidence(k), "text":mail[k]["quote"]}
        return row

    def key(name):
        return " ".join(name.split()).casefold()
    if service is None:
        with (folder/"leads.csv").open(encoding="utf-8-sig", newline="") as stream:
            crm = list(csv.DictReader(stream))
    else:
        crm = crm_records(service)
    counts = Counter(key(record["owner_name"]) for record in crm)
    # Matches are suggestions in this view. Never infer a mail identity for duplicate names.
    reviewed = {key(r["name"]):r for r in review["contacts"]}
    rows = []
    for index, lead in enumerate(crm, 1):
        name = key(lead["owner_name"])
        item = reviewed.get(name) if counts[name] == 1 else None
        if item and lead.get("identity", item["id"]) != item["id"]:
            item = None
        if not item:
            item = dict(id=-index, name=lead["owner_name"], priority=0, tag="Needs review",
                        label="New CRM record", history=[], tasks=[], focus="No reviewed match.",
                        step="Confirm this record, contact preferences and prior conversations in Sales.")
        row = enrich(item)
        if "tasks" in lead:
            row["tasks"] = lead["tasks"]
        status = lead["lead_status"].strip()
        closed = status.casefold() in {"closed/lost", "lost", "closed", "won", "closed/won", "disqualified"}
        row.update(seller=lead["salesperson"] or "Unassigned", status=status, closed=closed)
        if closed:
            row["tasks"] = []
            row["step"] = "Keep this record closed. Check the reason internally if needed."
            row["tag"] = status
        elif item.get("reviewedClosed"):
            row.update(tag="Check status", step="Reconcile the changed CRM status internally.")
        identity = lead.get("identity", item["id"])
        if identity > 0:
            row["crm"] = "https://yourcottoncandy.com/sales/leads/" + str(identity)
        rows.append(row)
    rows.sort(key=lambda item:(item["closed"],item["priority"]))
    inbox = [enrich(item) for item in review["inbox"] if key(item["name"]) not in counts]
    config = review["proposal"]
    packet = None
    if any(r["id"] == config["id"] and not r["closed"] for r in rows):
        packet = forecast(read("forecast"), config)
        packet.update(evidence(config["source"]))
    return dict(asof=review["checked_at"], live=bool(service), crmAt=service.now.isoformat() if service else review["checked_at"], rows=rows, inbox=inbox, packet=packet,
                alerts=reconcile_alerts(read("alerts")), sources=len(mail))
