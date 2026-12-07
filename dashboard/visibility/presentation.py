"""Read-only chart projections. Raw reports and historical scoring never change."""
import hashlib
import json
import re
from datetime import date
from functools import lru_cache
from pathlib import Path

from sqlalchemy import select, func

from .models import Report

LABELS = {"chatgpt": "ChatGPT", "gemini": "Gemini", "claude": "Claude", "muse": "Meta Muse"}
NULL_RATIO = {"n": None, "d": 0}


@lru_cache(maxsize=1)
def reviewed_history():
    return json.loads(Path(__file__).with_name("reviewed_history.json").read_text())


def actual_status(sample):
    if sample["status"] != "excluded":
        return sample["status"]
    owner = re.match(r"Owner cohort; actual result: (completed|blocked|error);", sample.get("notes", ""), re.I)
    if owner:
        return owner[1].lower()
    # Old Muse evidence uses an exclusion solely to keep personalized answers out
    # of the clean table. Never infer recommendations from the answer text.
    if sample["provider"] == "muse" and sample.get("answer", "").strip() and "personalized" in (sample.get("mode", "") + sample.get("notes", "")).lower():
        return "completed"
    return "excluded"


def coverage(report, provider, audience):
    rows = [s for s in report.get("samples", []) if s["provider"] == provider and s["prompt_id"].startswith("owner-") == (audience == "owner")]
    return dict(completed=sum(actual_status(s) == "completed" for s in rows), planned=len(rows))


def clean_geo(provider, planned):
    return dict(provider=provider["id"], audience="traveler", personalized=False,
                completed=provider["scored"], planned=planned,
                recommendations=provider["top_three"], citations=provider["citations"],
                citation_basis=provider["citation_basis"], comparable_key=None,
                note=f"{provider['model']} · {provider['mode']}. {provider['notes']}")


def compact(report):
    """Stored alongside the existing summary, without answers or personal data."""
    visuals = report.get("visuals", {})
    geo = []
    for p in report["providers"]:
        c = coverage(report, p["id"], "traveler")
        if p["id"] != "muse":
            geo.append(clean_geo(p, c["planned"]))
        else:
            geo.append(dict(provider="muse", audience="traveler", personalized=True,
                            **c, recommendations=NULL_RATIO, citations=NULL_RATIO,
                            citation_basis="unavailable", comparable_key=None,
                            note="Personalized side chats. Rates need a reviewed cohort score."))
        owner = coverage(report, p["id"], "owner")
        if owner["planned"]:
            geo.append(dict(provider=p["id"], audience="owner", personalized=p["id"] == "muse",
                            **owner, recommendations=NULL_RATIO, citations=NULL_RATIO,
                            citation_basis="unavailable", comparable_key=None,
                            note="Homeowner cohort. Rates need a reviewed company-level score."))
    keyed = {(g["provider"], g["audience"]): g for g in geo}
    for g in visuals.get("geo", []):
        keyed[(g["provider"], g["audience"])] = g
    return dict(geo=list(keyed.values()), seo=visuals.get("seo", []),
                key_gaps=visuals.get("key_gaps") or [a["title"] for a in report["actions"] if a["status"] not in {"verified", "implemented", "rejected"}][:3])


def projection(record, fingerprint=None):
    """Compatibility backfill is bound to exact immutable, reviewed revisions."""
    known = reviewed_history().get(str(record.get("id")))
    if known and fingerprint is None and "samples" in record:
        payload = {k: v for k, v in record.items() if k not in {"id", "revision", "created_at", "actor"}}
        encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
        fingerprint = hashlib.sha256((record["actor"] + "\n" + encoded).encode()).hexdigest()
    if known and known["revision"] == record["revision"] and known["fingerprint"] == fingerprint:
        extra = known["geo"]
        owner_plans = {g["provider"]: g["planned"] for g in extra if g["audience"] == "owner"}
        geo = [clean_geo(p, p["planned"] - owner_plans.get(p["id"], 0)) for p in record["providers"] if p["id"] != "muse"]
        return dict(geo=geo + extra, seo=known["seo"], key_gaps=known["key_gaps"])
    if "display" in record:
        return record["display"]
    if "samples" in record:
        return compact(record)
    # Unknown old revisions still remain readable; never guess supplemental rates.
    return dict(geo=[], seo=[], key_gaps=[a["title"] for a in record["actions"] if a["status"] not in {"verified", "implemented", "rejected"}][:3])


def history(db, through=None):
    from .service import SITE
    ids = select(func.max(Report.id)).where(Report.site == SITE).group_by(Report.week_start)
    stmt = select(Report.id, Report.revision, Report.week_start, Report.fingerprint, Report.summary).where(Report.site == SITE, Report.id.in_(ids))
    if through:
        stmt = stmt.where(Report.week_start <= through)
    rows = db.execute(stmt.order_by(Report.week_start.desc()).limit(104))
    result = []
    for r in rows:
        record = {**r.summary, "id": r.id, "revision": r.revision, "week_start": r.week_start.isoformat()}
        display = projection(record, r.fingerprint)
        result.append(dict(id=r.id, week=record["week_start"], revision=r.revision,
                           status=record["status"], **display))
    return list(reversed(result))


def dashboard(records):
    return dict(records=records, providers=LABELS)


def validate_visuals(report):
    """Optional future authoring contract. Never mine prose to invent scores."""
    from .service import ReportError, items, string, choice, day, integer, ratio, url
    if "visuals" not in report:
        return
    v = report["visuals"]
    if not isinstance(v, dict) or set(v) != {"key_gaps", "seo", "geo"}:
        raise ReportError("Visuals need key_gaps, seo and geo.")
    if not isinstance(v["key_gaps"], list) or len(v["key_gaps"]) > 5:
        raise ReportError("Provide at most five short key gaps.")
    for gap in v["key_gaps"]:
        string(gap, "Key gap", 180)
    seen = set()
    for m in items(v["seo"], "SEO chart observations", 64):
        if set(m) != {"engine", "metric", "value", "start", "end", "segment", "comparable_key", "source", "note"}:
            raise ReportError("SEO chart observation fields do not match the documented contract.")
        choice(m["engine"], {"google", "bing", "bing_ai"}, "Chart engine")
        choice(m["metric"], {"clicks", "impressions", "ctr", "position", "citations"}, "Chart metric")
        if (m["engine"] == "bing_ai") != (m["metric"] == "citations"):
            raise ReportError("Keep Bing AI citations separate from organic search.")
        start, end = day(m["start"], "Period start"), day(m["end"], "Period end")
        if (end - start).days != 6 or end > date.fromisoformat(report["observed_end"][:10]):
            raise ReportError("Charts use complete, observed seven-day periods.")
        value = m["value"]
        if value is not None:
            import math
            if type(value) not in (int, float) or not math.isfinite(value) or value < 0 or (m["metric"] == "ctr" and value > 100):
                raise ReportError("Invalid chart value; unknown measurements must be null.")
        for field in ("segment", "note"):
            string(m[field], field, 1000)
        if m["comparable_key"] is not None:
            string(m["comparable_key"], "Comparable series key", 180)
        url(m["source"])
        key = (m["engine"], m["metric"], m["start"], m["end"], m["segment"])
        if key in seen:
            raise ReportError("Duplicate chart observation.")
        seen.add(key)
    seen = set()
    for g in items(v["geo"], "GEO cohorts", 8):
        if set(g) != {"provider", "audience", "personalized", "completed", "planned", "recommendations", "citations", "citation_basis", "comparable_key", "note"}:
            raise ReportError("GEO cohort fields do not match the documented contract.")
        choice(g["provider"], set(LABELS), "Provider")
        choice(g["audience"], {"traveler", "owner"}, "Audience")
        if type(g["personalized"]) is not bool or g["personalized"] != (g["provider"] == "muse"):
            raise ReportError("Muse must stay in the separate personalized cohort.")
        key = g["provider"], g["audience"]
        if key in seen:
            raise ReportError("Duplicate GEO cohort.")
        seen.add(key)
        counts = coverage(report, *key)
        for field in ("completed", "planned"):
            integer(g[field], field, 200)
            if g[field] != counts[field]:
                raise ReportError("Chart coverage must reconcile with actual sample results.")
        for field in ("recommendations", "citations"):
            ratio(g[field], field)
            if g[field]["d"] > g["completed"]:
                raise ReportError("Chart denominator exceeds completed cohort coverage.")
        choice(g["citation_basis"], {"complete_only", "legacy", "unavailable"}, "Citation basis")
        if g["citation_basis"] == "unavailable" and g["citations"]["d"]:
            raise ReportError("Unavailable citations cannot have a scored denominator.")
        complete_captures = sum(
            s["provider"] == g["provider"]
            and s["prompt_id"].startswith("owner-") == (g["audience"] == "owner")
            and actual_status(s) == "completed" and s.get("citation_complete") is True
            for s in report["samples"]
        )
        if g["citation_basis"] == "complete_only" and g["citations"]["d"] > complete_captures:
            raise ReportError("Citation rates require complete source captures.")
        if not g["personalized"] and g["audience"] == "traveler":
            p = next(p for p in report["providers"] if p["id"] == g["provider"])
            if g["recommendations"] != p["top_three"] or g["citations"] != p["citations"] or g["citation_basis"] != p["citation_basis"]:
                raise ReportError("Clean traveler chart scores must preserve the provider scorecard.")
        if g["comparable_key"] is not None:
            string(g["comparable_key"], "Matched test conditions key", 180)
            if g["personalized"]:
                raise ReportError("Personalized scores are descriptive observations, not matched clean trends.")
        string(g["note"], "Cohort note", 3000)
