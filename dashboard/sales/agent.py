"""Owner-sales workbench. Deterministic triage, no outbound or background work."""
import re
from collections import defaultdict
from datetime import timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select, or_
from . import validation as v, agent_guidance
from .caller import caller_status
from .models import (Activity, Contact, Deal, DealContact, DealProperty, OwnerEstimate,
                     OwnerInquiry, Property, Source, Task, Intake, Permission)

CHANNELS = ("Website", "Email", "Messenger", "Instagram", "Referral", "Phone")
DELIVERY = ("failed", "pending", "sent", "sending", "review", "unknown")
SUSPICIOUS = re.compile(r"^\d+[a-z]+\d+$", re.I)
STOP = re.compile(r"\b(?:unsubscribe|stop (?:contacting|messaging|calling)|do not contact|remove me)\b", re.I)


def ingest(s, data):
    """Idempotent across a form and copies bearing the same original reference."""
    v.fields(data, {"channel", "external_id", "website_reference", "received_at", "name",
                    "email", "phone", "home", "message", "delivery"})
    channel = v.choice(data.get("channel"), CHANNELS, "source")
    external = v.string(data.get("external_id"), "Original ID", 240, True)
    web = v.string(data.get("website_reference"), "Website reference", 240)
    if web and channel != "Email":
        raise v.SalesError("Only a copy received by email can cite a website reference.")
    key = "Website/" + web if web else f"{channel}/{external}"
    received = v.instant(data.get("received_at"), "Received", True)
    if received > s.now + timedelta(minutes=5):
        raise v.SalesError("An inquiry cannot arrive in the future.")
    payload = dict(name=v.string(data.get("name"), "Owner", 240, True),
                   email=v.email(data.get("email")), phone=v.string(data.get("phone"), "Phone", 80),
                   home=v.string(data.get("home"), "Property", 500),
                   message=v.string(data.get("message"), "Message", 10000, True))
    delivery = v.choice(data.get("delivery", "unknown"), DELIVERY, "delivery status")
    row = s.db.scalar(select(OwnerInquiry).filter_by(reference=key).with_for_update())
    if row:
        if row.payload != payload:
            raise v.SalesError("This reference contains different details. Check the source before linking.", 409)
        if channel not in row.channels or (channel == "Website" and delivery != row.delivery):
            row.channels = list(dict.fromkeys(row.channels + [channel]))
            if channel == "Website" and delivery != "unknown":
                row.delivery = delivery
            row.version += 1
            row.updated_at = s.now
        return {"id": row.id, "state": row.state, "duplicate": True}
    row = OwnerInquiry(reference=key, payload=payload, channels=[channel], delivery=delivery,
                       received_at=received, created_at=s.now, updated_at=s.now)
    s.db.add(row)
    s.db.flush()
    return {"id": row.id, "state": row.state, "duplicate": False}


def match_index(s, payloads):
    """Index only matching contacts, including US numbers with or without +1."""
    emails = {p["email"].casefold() for p in payloads if p["email"]}
    phones = set()
    for p in payloads:
        number = v.phone_key(p["phone"])
        if number:
            phones.add(number)
            if len(number) == 10:
                phones.add("1" + number)
            if len(number) == 11 and number.startswith("1"):
                phones.add(number[1:])
    by_key = defaultdict(dict)
    stmt = (select(Deal, Contact.email_key, Contact.phone_key).select_from(Deal)
            .join(DealContact, DealContact.deal_id == Deal.id)
            .join(Contact, Contact.id == DealContact.contact_id)
            .where(or_(Contact.email_key.in_(emails), Contact.phone_key.in_(phones)),
                   Deal.is_test.is_(False)).order_by(Deal.id))
    for d, email, phone in s.db.execute(stmt):
        for key in (email, phone, phone[1:] if phone and len(phone)==11 and phone.startswith("1") else None,
                    "1"+phone if phone and len(phone)==10 else None):
            if key:
                by_key[key][d.id] = dict(id=d.id, title=d.title, version=d.version,
                                       open=d.outcome=="open", seller=d.assigned_user_id)
    return by_key


def matches(s, p, index=None):
    index = match_index(s, [p]) if index is None else index
    return list({**index[(p["email"] or "").casefold()], **index[v.phone_key(p["phone"])]}.values())


def describe_inquiry(s, row, index):
    p = row.payload
    flags = []
    if row.delivery in ("failed", "review", "pending", "sending"):
        flags.append("Team notification " + row.delivery)
    if SUSPICIOUS.match(p["name"]) or SUSPICIOUS.match(p["message"].strip()):
        flags.append("Possible spam")
    if STOP.search(p["message"]):
        flags.append("Check opt-out")
    if not p["phone"] and not p["email"]:
        flags.append("Verify contact")
    if row.reviewed_by and row.reviewed_by.startswith("rule:"):
        flags.insert(0, row.reviewed_by[5:])
    if row.reference.startswith("Website/") and row.state=="pending" and s.now-row.received_at>timedelta(hours=24):
        flags.append("Check first reply")
    if row.reference.startswith("Email/review-"):
        flags.insert(0, "Verify history")
    candidates = matches(s,p,index)
    draft = None
    if row.state=="pending" and not candidates and not {"Check opt-out","Verify contact","Possible spam"}.intersection(flags):
        draft = agent_guidance.reply(p["name"],p["message"])
    return dict(**p, draft=draft, id=row.id, version=row.version, channels=row.channels, state=row.state,
                received=row.received_at, reference=row.reference, flags=flags, matches=candidates)


def active(s, identity, version):
    deal = s.deal(identity, v.integer(version, "Lead version"), lock=True)
    if deal.outcome != "open" or deal.is_test or deal.lead_status == "closed_lost":
        raise v.SalesError("Choose an active owner record.", 409)
    if deal.assigned_user_id and s.actor != f"user:{deal.assigned_user_id}" and not s.manager:
        raise v.SalesError("The assigned salesperson or management must handle this owner.", 403)
    return deal


def review(s, identity, data):
    v.fields(data, {"version", "action", "deal_id", "deal_version", "seller", "due_local", "title"})
    row = s.row(OwnerInquiry, identity, lock=True)
    if row.version != v.integer(data.get("version"), "Inquiry version"):
        raise v.SalesError("This inquiry has changed. Refresh and review the latest information.", 409)
    action = v.choice(data.get("action"), ("create", "link", "hold", "restore"), "review action")
    if row.state != ("held" if action == "restore" else "pending"):
        raise v.SalesError("This inquiry has already been reviewed.", 409)
    p = row.payload
    if action in ("hold", "restore"):
        row.state = "held" if action == "hold" else "pending"
        s.log(None, "inquiry_review", changes={"inquiry": row.id, "state": row.state})
    else:
        candidates = matches(s, p)
        if action == "create":
            if candidates:
                raise v.SalesError("Review the existing contact before creating another lead.", 409)
            seller = s.user(data.get("seller"), required=True)
            if not s.manager and s.actor != f"user:{seller}":
                raise v.SalesError("Only management can assign this to another salesperson.", 403)
            result = s.capture_lead(dict(owner_name=p["name"], email=p["email"], phone=p["phone"],
                                         address=p["home"], source_name=row.channels[0],
                                         assigned_user_id=seller))
            deal = s.deal(result["id"])
            due = s.task_time(data)
            if due <= s.now:
                raise v.SalesError("Choose a future follow-up time.")
            s.set_primary(deal, {"title": data.get("title"), "due_local": data.get("due_local")})
        else:
            identity = v.integer(data.get("deal_id"), "Matched owner")
            if identity not in {item["id"] for item in candidates}:
                raise v.SalesError("No matching email or phone. Recheck the owner.", 409)
            deal = active(s, identity, data.get("deal_version"))
        # Preserve the original time even on backfill. Delivery to the team isn't an owner reply.
        s.db.add(Activity(deal_id=deal.id, kind="owner_inquiry", direction="inbound",
                          actor=s.actor, actor_name=s.actor_name, body=p["message"],
                          changes={"inquiry": row.id, "source": row.channels[0], "home": p["home"]},
                          occurred_at=row.received_at))
        deal.last_inbound_at = max(deal.last_inbound_at or row.received_at, row.received_at)
        if not deal.last_outbound_at or deal.last_inbound_at > deal.last_outbound_at:
            deal.needs_reply = True
        s.changed(deal)
        row.state, row.deal_id = "linked", deal.id
        s.log(deal, "inquiry_review", changes={"inquiry": row.id, "action": action})
    row.reviewed_by = s.actor
    row.version += 1
    row.updated_at = s.now
    return {"state": row.state, "deal_id": row.deal_id}


def follow_up(s, deal, data):
    v.fields(data, {"version", "title", "due_local", "seller", "blocker"})
    seller = s.user(data.get("seller"), required=True)
    if seller != deal.assigned_user_id and not s.manager and (deal.assigned_user_id or s.actor != f"user:{seller}"):
        raise v.SalesError("Only management can change the assigned salesperson.", 403)
    if s.task_time(data) <= s.now:
        raise v.SalesError("Choose a future follow-up time.")
    blocker = v.string(data.get("blocker"), "Decision blocker", 500, True)
    s.patch(deal.id, {"version": deal.version, "assigned_user_id": seller,
                      "next_action": {"title": data.get("title"), "assigned_user_id": seller,
                                      "due_local": data.get("due_local")}})
    s.log(deal, "agent_blocker", blocker, direction="internal")
    return {"id": deal.id}


def suggestion(text):
    rules = (
        (r"supplies|restock|cleaning|repair|damage|inspection|care for",
         "Who looks after the home?", "Walk through home checks, supplies and repair approvals."),
        (r"fee|commission|payout|platform|deduct",
         "How is the fee calculated?", "Review one booking together, including cleaning and platform fees."),
        (r"keep|reserve|our own|thanksgiving|family|christmas",
         "Which dates can the owner keep?", "Confirm personal dates before updating the rental estimate."),
        (r"switch|existing manager|notice period|current manager",
         "When can management change?", "Check notice dates and how existing reservations will transfer."),
        (r"estimate|revenue|earn|income|forecast",
         "What could this home earn?", "Confirm home details, owner dates and comparable rentals."),
        (r"feature|collaboration", "Is this a management inquiry?", "Clarify whether they want hosting help or a feature."),
    )
    for pattern, question, step in rules:
        if re.search(pattern, text, re.I):
            return question, step
    return "Owner priorities still need confirmation.", "Ask what the owner wants to change and when."


def latest_rows(s, model, ids, *filters, order):
    stmt = (select(model).where(model.deal_id.in_(ids), *filters)
            .distinct(model.deal_id).order_by(model.deal_id, order.desc(), model.id.desc()))
    return {row.deal_id: row for row in s.db.scalars(stmt)}

def board(s, review_path=None, *, overview=False):
    reviewed = agent_guidance.lead_notes(review_path)
    zone = s.settings().timezone
    now = s.now.astimezone(ZoneInfo(zone))
    deals = list(s.db.scalars(select(Deal).where(Deal.is_test.is_(False), Deal.outcome == "open")))
    ids = [d.id for d in deals]
    sources = {r.id: r.name for r in s.db.scalars(select(Source))}
    contacts = defaultdict(list)
    for link in s.db.scalars(select(DealContact).where(DealContact.deal_id.in_(ids))):
        contacts[link.deal_id].append(link.contact_id)
    # Match the CRM's most recent per-channel decision, including merged records.
    restrictions = (select(Permission.contact_id, Permission.status, Contact.merged_into_id)
                    .join(Contact, Contact.id == Permission.contact_id)
                    .distinct(Permission.contact_id, Permission.channel)
                    .order_by(Permission.contact_id, Permission.channel, Permission.created_at.desc(), Permission.id.desc()))
    blocked = {parent or cid for cid, status, parent in s.db.execute(restrictions)
               if status in ("opted_out", "blocked")}
    homes = defaultdict(list)
    for did, prop in s.db.execute(select(DealProperty.deal_id, Property).join(
            Property, Property.id == DealProperty.property_id).where(DealProperty.deal_id.in_(ids))):
        homes[did].append(prop.address or prop.name or prop.market)
    tasks = defaultdict(list)
    for task in s.db.scalars(select(Task).where(Task.deal_id.in_(ids), Task.status == "open")
                             .order_by(Task.due_at, Task.id)):
        tasks[task.deal_id].append(task)
    incoming = latest_rows(s, Activity, ids, Activity.direction == "inbound", order=Activity.occurred_at)
    outgoing = latest_rows(s, Activity, ids, Activity.direction == "outbound", order=Activity.occurred_at)
    notes = latest_rows(s, Activity, ids, Activity.kind == "note", order=Activity.occurred_at)
    verified = latest_rows(s, Activity, ids, Activity.kind == "reply_verified", order=Activity.occurred_at)
    blockers = latest_rows(s, Activity, ids, Activity.kind == "agent_blocker", order=Activity.occurred_at)
    estimates = latest_rows(s, OwnerEstimate, ids, order=OwnerEstimate.number)
    rows = []
    for d in deals:
        i = d.id
        message, reply, note, blocker = (group.get(i) for group in (incoming, outgoing, notes, blockers))
        task = tasks[i][0] if tasks[i] else None
        primary = next((t for t in tasks[i] if t.is_primary), None)
        packet = estimates.get(i)
        unanswered = bool(message and d.needs_reply and (not reply or message.occurred_at > reply.occurred_at))
        last = message if unanswered else max((x for x in (reply,note,message) if x), key=lambda x:x.occurred_at, default=None)
        if (not unanswered and i in verified and
                (not last or verified[i].occurred_at > last.occurred_at)):
            last = verified[i]
        context = message or note
        reason, step = suggestion((context.body if context else d.summary) or "")
        if blocker and (not message or blocker.occurred_at >= message.occurred_at):
            reason = blocker.body
        if not unanswered and task:
            step = task.title
        if last and last.kind == "reply_verified":
            if not task and not blocker:
                reason, step = "Reply logged. Next decision unconfirmed.", "Schedule a follow-up based on the last conversation."
        overdue = task and task.due_at < now
        awaiting = packet and not packet.approved_at
        flags = []
        if unanswered:
            flags.append("Awaiting reply")
        if overdue:
            flags.append("Overdue")
        if not d.assigned_user_id:
            flags.append("Unassigned")
        if awaiting:
            flags.append("Pricing review")
        if not task:
            flags.append("No next step")
        elif not overdue and task.due_at.astimezone(now.tzinfo).date() == now.date():
            flags.append("Due today")
        if not flags:
            flags.append("Upcoming")
        held = not blocked.isdisjoint(contacts[i])
        if held or (message and STOP.search(message.body or "")):
            flags = ["Contact on hold"]
            reason, step = "Check contact restrictions.", "Review permissions internally. Do not contact this owner."
        elif awaiting and not unanswered:
            reason, step = "Pricing needs management approval.", "Review the assumptions and management terms."
        rank = ("Awaiting reply", "Overdue", "Unassigned", "Pricing review", "No next step",
                "Due today", "Upcoming", "Contact on hold").index(flags[0])
        at = message.occurred_at if unanswered else task.due_at if task else d.created_at
        rows.append(dict(id=i, name=d.title, version=d.version, seller=d.assigned_user_id,
                         stage=v.LEAD_STATUSES[caller_status(d)], source=sources[d.source_id], homes=homes[i],
                         flags=flags, reason=reason, step=step, rank=rank, at=at, due=task.due_at if task else None,
                         task=task.title if task else None, primary=primary.title if primary else None,
                         message_id=message.id if message else None, latest=last.body if last else d.summary, direction=last.direction if last else None,
                         occurred=last.occurred_at if last else None,
                         estimate=dict(number=packet.number, prepared=packet.prepared_by, packet=packet.packet,
                                       approved=packet.approved_by, approved_at=packet.approved_at) if packet else None))
        agent_guidance.guide(rows[-1], d, last, reviewed, now)
        rows[-1]["open_tasks"] = [dict(title=t.title, due=t.due_at, seller=t.assigned_user_id) for t in tasks[i]]
        if overview:
            row = rows[-1]
            row["status"] = caller_status(d)
            row["open_tasks"] = [s.task_dict(t) for t in tasks[i]]
            row["approval"] = bool(awaiting)
            if awaiting and row["rank"] != 7:
                terms = packet.packet.get("inputs") or {}
                row["pricing"] = dict(plan=terms.get("plan"), fee=terms.get("fee_percent"),
                                      exception=bool(terms.get("exception")), version=packet.number)
            row["inbound"] = message.occurred_at if unanswered else None
            for key in ("draft", "estimate", "message_id", "primary"):
                row.pop(key, None)
    rows.sort(key=lambda r: (r["rank"], r["at"], r["id"]))
    if overview:
        # Management view needs a count, never the payloads of held forms or the estimate packets.
        pending = s.db.query(OwnerInquiry).filter_by(state="pending").count()
        return dict(rows=rows, pending=pending, now=now, timezone=zone, manager=s.manager)
    records = list(s.db.scalars(select(OwnerInquiry).where(OwnerInquiry.state.in_(("pending", "held")))
                                .order_by(OwnerInquiry.received_at, OwnerInquiry.id)))
    index = match_index(s, [r.payload for r in records])
    inbox = [describe_inquiry(s, row, index) for row in records]
    failures = list(s.db.scalars(select(Intake.id).where(Intake.status == "failed"))) if s.manager else []
    scan = s.db.scalar(select(Activity).where(Activity.kind == "inquiry_scan").order_by(Activity.id.desc()).limit(1))
    inbox.sort(key=lambda item: ("Possible spam" in item["flags"], item["received"]))
    from .agent_daily import last_run
    run=last_run(s.db)
    health = dict(at=run.occurred_at, counts=run.changes,
                  stale=now - run.occurred_at > timedelta(hours=26)) if run else None
    return dict(rows=rows, inbox=inbox, health=health, failures=failures, scan=scan.occurred_at if scan else None, now=now, timezone=zone,
                users=list(s.users.values()), manager=s.manager, actor=int(s.actor.split(":")[1]) if s.actor.startswith("user:") else None)


def confirm_reply(s, deal, data):
    """Internal evidence of a reply already sent. Never creates an outbound action."""
    v.fields(data, {"version", "channel", "evidence", "message_id"})
    msg = s.db.scalar(select(Activity).filter_by(deal_id=deal.id, direction="inbound")
                      .order_by(Activity.occurred_at.desc(), Activity.id.desc()).limit(1))
    if (not msg or msg.id != v.integer(data.get("message_id"), "Message") or
            not deal.needs_reply or (deal.last_outbound_at and deal.last_outbound_at >= msg.occurred_at)):
        raise v.SalesError("The conversation has changed. Check the latest message.", 409)
    channel = v.choice(data.get("channel"), ("Email", "Phone", "Messenger", "Instagram", "SMS", "WhatsApp"), "channel")
    evidence = v.string(data.get("evidence"), "Reply notes or source", 2000, True)
    s.patch(deal.id, {"version": deal.version, "acknowledge_reply": True})
    s.log(deal, "reply_verified", evidence, direction="internal",
          changes={"inbound_id": msg.id, "channel": channel})
    return {"id": deal.id}
