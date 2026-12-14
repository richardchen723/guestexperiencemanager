"""Local rules for review drafts. No model, email, logging or delivery client."""
from datetime import datetime, timedelta
import json
from pathlib import Path
import re


def lead_notes(path):
    if not path:
        return {}
    review = json.loads((Path(path)/"review.json").read_text())
    mail = json.loads((Path(path)/"mail.json").read_text())
    return {item["id"]: dict(item, at=datetime.fromisoformat(mail[item["history"][-1][0]]["at"].replace("Z", "+00:00")))
            for item in review["contacts"] if item.get("history")}


def reply(name, context, followup=False):
    first = (name or "").split()
    first = first[0] if first and re.fullmatch(r"[A-Za-zÀ-ÿ’-]{2,30}",first[0]) else "there"
    greeting = f"Hi {first},\n\n"
    if re.search(r"lease|tenant|long.term", context, re.I):
        body = "Are you looking for help hosting short stays, or for a tenant on a longer lease? That distinction will help us tell you whether we’re the right fit."
    elif re.search(r"feature|list my|your website", context, re.I):
        body = "Would you like to discuss featuring your property, or are you looking for a team to manage bookings and care for the home? I’d be happy to talk through what each would involve."
    elif re.search(r"fee|commission|payout|platform|deduct", context, re.I):
        body = "Would it help to walk through one booking together? We can separate the nightly rate, cleaning, platform charges and management costs so you can see what you’d keep."
    elif re.search(r"repairs?|inspection|damage|care for|cleaning", context, re.I):
        body = "What would you most like someone local to handle when you’re away? We can walk through how we coordinate turnovers and repairs, and agree on which decisions stay with you."
    elif followup:
        body = "Have your plans for the home changed since we last spoke? If you’re still weighing options, what would be most useful to clarify before you decide?"
    else:
        body = "Thanks for telling us about your home. Which weeks would you like to keep for yourself, and what would you most like help with? We can use that to shape a realistic rental estimate and a plan for looking after the property."
    return greeting+body


def guide(row, deal, latest, reviewed, now):
    if row["rank"] == 7:
        return
    history = reviewed.get(deal.id)
    at = latest.occurred_at if latest else deal.created_at
    if (history and history["name"].casefold()==deal.title.casefold()
            and history["at"] > at and row["rank"] != 0):
        at = history["at"]
        row.update(latest=history["history"][-1][1], occurred=at, direction="reviewed",
                   reason=history["focus"], step=history["step"], issue=history.get("issue"))
        row["flags"].append(history["tag"])
        if history.get("draft"):
            row["draft"] = history["draft"]
    if at <= now - timedelta(days=7) and (not row["due"] or row["due"] <= now):
        row["flags"].append("Stalled")
    if row["rank"]!=0 and not latest and not history and row["stage"]=="New":
        row["flags"].append("Check first reply")
    if not row.get("draft") and row["rank"] not in (6,7):
        row["draft"] = reply(deal.title, row["latest"] or row["reason"],
                             bool(latest and latest.direction=="outbound"))
