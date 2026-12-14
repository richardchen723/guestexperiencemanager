"""Run with python -m scripts.preview_sales_agent. Only accepts a disposable local preview database."""
import os
import secrets
from datetime import datetime, timezone, timedelta
from pathlib import Path
from types import SimpleNamespace


from flask import Flask, request, redirect, session, abort
from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import sessionmaker


USERS = {1: {"id": 1, "name": "Maya Lee"}, 2: {"id": 2, "name": "Alex Rivera"}}
SAMPLE = dict(plan="Luxe", basis="net_receipts", fee_percent=20, owner_nights=35, booked=210,
              home="Belfair · Waterfront home", adr=620, cleaning_collected=10800, platform_fees=14800,
              cleaning_paid=12500, supplies=0, other=2800,
              evidence="Illustrative year with 35 personal nights and 60 turnovers. Confirm seasonal rates and comparable homes.")


def seed(db):
    from dashboard.sales.service import SalesService
    from dashboard.sales.models import Deal
    from dashboard.sales import estimates, agent
    if db.scalar(select(Deal.id).limit(1)):
        return
    now = datetime.now(timezone.utc)
    s = SalesService(db, actor="user:1", actor_name=USERS[1]["name"], users=USERS, now=now)
    for name, home, source, age, due, question, title in [
        ("Avery Morgan", "Belfair · Waterfront home", "Website", 27, -3,
         "We’re comparing two managers. Is your fee based on what the guest pays or what lands in our account? Could you show us an example?",
         "Walk through the management fee"),
        ("Jordan Reed", "Whidbey Island · Cottage", "Messenger", 6, 4,
         "We spend every August there with our kids. Can we keep that month and still make the numbers work?",
         "Confirm summer dates"),
        ("Nina Ellis", "Port Angeles · Chalet", "Referral", 60, -28,
         "We live out of state. Who would notice a leak or arrange repairs while we’re away?", "Discuss the home care plan"),
        ("Evan Brooks", "Lake Sutherland · Cabin", "Email", 28, None,
         "Could you estimate a full year if we rent it after the summer?", "Review annual earnings"),
        ("Kai Jones", "Hood Canal · Beach house", "Phone", 10, 48,
         "Our current manager requires notice. Can you help with the handoff?", "Confirm the notice period"),
    ]:
        email = name.split()[0].lower() + "@example.invalid"
        result = s.capture_lead(dict(owner_name=name, email=email, address=home, assigned_user_id=1,
                                     source_name=source, lead_status="qualified" if age > 20 else "contacted"))
        d = s.deal(result["id"])
        cid = result["contacts"][0]["id"]
        s.add_activity(d.id, dict(version=d.version, body=question, kind="email" if source != "Phone" else "call",
                                  contact_id=cid, direction="inbound", occurred_at=(now-timedelta(hours=age)).isoformat()))
        if name.startswith(("Nina", "Evan", "Kai")):
            s.permission(d.id, dict(version=d.version, contact_id=cid, channel="email", status="allowed",
                                    basis="Fictional consent for this example.", source_url="https://example.invalid/test"))
            response = {"Nina": "I’ll walk you through how we handle repairs on our call.",
                        "Evan": "Could you share how often you plan to use the cabin?",
                        "Kai": "Let’s review your renewal date and the bookings already in place."}[name.split()[0]]
            s.add_activity(d.id, dict(version=d.version, body=response, kind="email", contact_id=cid,
                                      direction="outbound", occurred_at=(now-timedelta(hours=age-2)).isoformat()))
        if due:
            s.set_primary(d, dict(title=title, due_at=(now+timedelta(hours=due)).isoformat()))
        if name.startswith("Avery"):
            estimates.save(s, d, {"version": d.version, "inputs": SAMPLE})
    for n, (channel, name, email, home, msg, age) in enumerate([
        ("Website", "Casey Park", "casey", "Port Angeles · Three bedrooms",
         "We’d like to host next spring. What would you take care of if we live several hours away?", 32),
        ("Email", "Jordan Reed", "jordan", "Whidbey Island · Cottage",
         "I checked with my family. August 3–24 are the dates we need.", 3),
        ("Website", "124demo52", "test", None, "124demo52", 2),
        ("Instagram", "Robin Lane", None, None, "How can I get my cabin featured on your page?", 1),
    ]):
        event = dict(channel=channel, name=name, email=email+"@example.invalid" if email else None,
                     home=home, message=msg, received_at=(now-timedelta(hours=age)).isoformat(),
                     external_id="EX-170"+str(n), delivery="failed" if n == 0 else "unknown")
        agent.ingest(s, event)
        if n == 2:
            agent.ingest(s, {**event, "channel": "Email", "external_id": "mail-212",
                             "website_reference": event["external_id"]})
    db.commit()


def create_preview():
    url = make_url(os.environ["SALES_PREVIEW_DATABASE_URL"])
    if (url.host != "127.0.0.1" or url.database != "codex_sales_preview_eh" or
            url.drivername != "postgresql" or url.query or not url.port):
        raise RuntimeError("Use an isolated local preview database.")
    os.environ.update(DATABASE_URL=os.environ["SALES_PREVIEW_DATABASE_URL"],
                      OPENAI_API_KEY="unused", SECRET_KEY=secrets.token_hex(32))
    from dashboard.sales import routes
    from dashboard.sales.models import migrate
    engine = create_engine(url)
    with engine.begin() as c:
        migrate(c)
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    with factory() as db:
        seed(db)
    root = Path(__file__).resolve().parents[1] / "dashboard"
    app = Flask(__name__, template_folder=str(root/"templates"), static_folder=str(root/"static"))
    app.config.update(SECRET_KEY=os.environ["SECRET_KEY"], EH_SALES_AGENT=True, SALES_LOCAL_PREVIEW=True,
                      SESSION_COOKIE_NAME="eh_sales_preview", SESSION_COOKIE_SAMESITE="Strict", TEMPLATES_AUTO_RELOAD=True)

    # This feed is synthetic. Checking it repeatedly demonstrates source deduplication.
    stamp = (datetime.now(timezone.utc) - timedelta(minutes=25)).isoformat()
    app.config["EH_AGENT_SOURCES"] = {"Sample email": lambda: [
        dict(channel="Email", external_id="sample-inquiry-5", received_at=stamp, name="Taylor Ross",
             email="ross@example.invalid", home="Olympic Peninsula · Lodge",
             message="We’re taking over a vacation home in March. Could you help us plan a handoff?")
    ]}

    def user():
        u = USERS[session.get("role", 2)]
        return SimpleNamespace(user_id=u["id"], name=u["name"], deleted_at=None,
                               email="preview@example.invalid", is_admin=lambda: False)

    @app.before_request
    def local_only():
        if request.remote_addr != "127.0.0.1" or request.host.split(":")[0] != "127.0.0.1" or request.headers.get("X-API-Key") or request.headers.get("Authorization"):
            abort(403)

    @app.context_processor
    def shell():
        return dict(current_user=user(), feature_access={"sales": True}, accessible_feature_keys=["sales"])

    @app.after_request
    def local(response):
        response.headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; form-action 'self'"
        if response.mimetype == "text/html":
            html = response.get_data(as_text=True).replace("Hostaway Insights", "Cotton Candy").replace(
                "<strong>Hostaway</strong>", "<strong>Cotton Candy</strong>").replace(
                "Live workspace", "Sample data only").replace("System connected", "Local preview")
            response.set_data(html)
        return response

    @app.post("/preview/role")
    def role():
        if not session.get("sales_csrf") or session["sales_csrf"] != request.form.get("csrf"):
            abort(403)
        session["role"] = 1 if session.get("role", 2) == 2 else 2
        return redirect("/sales/agent")

    for endpoint in ("home", "api_docs", "auth.profile_page", "auth.logout"):
        app.add_url_rule("/" if endpoint == "home" else "/preview/"+endpoint, endpoint,
                         lambda: redirect("/sales/agent"))
    routes.get_session = factory
    routes.reference_data = lambda: (USERS, {})
    routes.check_feature_access = lambda _: None
    routes.get_current_user = user
    routes.user_can_access_feature = lambda u, f: f == "sales" or (u.user_id == 2 and f == "sales_management")
    app.register_blueprint(routes.sales_bp)
    return app


if __name__ == "__main__":
    port = 5281 if os.environ.get("EH_OWNER_SALES_PREVIEW") == "1" else 5279
    create_preview().run(host="127.0.0.1", port=port, use_reloader=False, debug=False)
