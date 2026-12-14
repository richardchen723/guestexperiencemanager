"""Single USD calculation and document source for a single home and 365 nights."""
from decimal import Decimal, ROUND_HALF_UP
from sqlalchemy import select

from . import validation as v
from .models import OwnerEstimate

PLANS = {"Essential": 10, "Luxe": 20}
AMOUNTS = ("adr", "cleaning_collected", "platform_fees", "cleaning_paid", "supplies", "other")


def financials(lodging, cleaning_collected, platform_fees, cleaning_paid, supplies, other, rate, basis):
    """Shared fee math for annual assumptions and linked-inventory forecasts."""
    gross = lodging + cleaning_collected
    receipts = gross - platform_fees
    if receipts < 0:
        raise v.SalesError("Platform fees exceed gross receipts.")
    base, description = {
        "net_receipts": (receipts, "lodging plus cleaning fees collected from guests, less platform fees"),
        "lodging": (lodging, "lodging only, before platform fees and excluding cleaning fees"),
    }[basis]
    fee = (base * rate / 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    net = receipts - fee - cleaning_paid - supplies - other
    return gross, base, description, fee, net


def calculate(data):
    v.fields(data, {*AMOUNTS, "home", "plan", "owner_nights", "booked", "fee_percent",
                    "evidence", "exception", "basis"})
    home = v.string(data.get("home"), "Home", 500, True)
    plan = v.choice(data.get("plan"), PLANS, "plan")
    basis = v.choice(data.get("basis"), ("net_receipts", "lodging"), "fee basis")
    owner = v.integer(data.get("owner_nights"), "Nights reserved for the owner", 0, 365)
    booked = v.integer(data.get("booked"), "Booked nights", 1, 365)
    if booked + owner > 365:
        raise v.SalesError("Booked and owner nights cannot exceed 365.")
    rate = v.money(data.get("fee_percent"), "Fee percentage", 100)
    if rate is None or rate <= 0:
        raise v.SalesError("Enter a management percentage above zero.")
    exception = v.string(data.get("exception"), "Pricing explanation", 2000,
                         rate != PLANS[plan] or basis != "net_receipts")
    evidence = v.string(data.get("evidence"), "Forecast assumptions and source", 2000, True)
    amounts = {}
    for key in AMOUNTS:
        value = v.money(data.get(key), key.replace("_", " ").capitalize(), 10000000)
        if value is None:
            raise v.SalesError(f"Enter {key.replace('_', ' ')} in USD. Use zero only if confirmed.")
        amounts[key] = value
    if not amounts["adr"]:
        raise v.SalesError("Enter the average nightly rate.")
    if plan == "Luxe" and amounts["supplies"]:
        raise v.SalesError("Luxe includes everyday guest supplies. Set owner supplies to zero.")
    lodging = booked * amounts["adr"]
    gross, base, description, fee, net = financials(
        lodging, amounts["cleaning_collected"], amounts["platform_fees"], amounts["cleaning_paid"],
        amounts["supplies"], amounts["other"], rate, basis)
    scope = ("Enchanted Havens covers everyday guest supplies and restocking under Luxe."
             if plan == "Luxe" else "The owner pays for everyday guest supplies under Essential.")
    terms = (f"Under {plan}, the management fee is {rate.normalize():f}% of {description}. "
             f"Taxes are excluded. {scope} Cleaning costs are accounted for separately.")
    limit = ("This estimate depends on rates, demand and actual expenses. It excludes mortgage "
             "payments, income taxes and any costs outside this forecast.")
    proposal = (f"This forecast for {home} sets aside {owner} nights for your own stays. At {booked} booked "
                f"nights averaging ${amounts['adr']:,.2f}, estimated annual lodging revenue is "
                f"${lodging:,.2f}. After the costs shown, your estimated balance is ${net:,.2f}. "
                f"{terms} {limit}")
    return v.jsonable(dict(
        inputs=dict(**amounts, home=home, plan=plan, basis=basis, booked=booked, owner_nights=owner,
                    fee_percent=rate, exception=exception, evidence=evidence),
        currency="USD", lodging=lodging, gross=gross, basis_amount=base, fee=fee,
        net=net, proposal=proposal, terms=terms, limit=limit,
    ))


def latest(s, deal_id):
    return s.db.scalar(select(OwnerEstimate).filter_by(deal_id=deal_id)
                       .order_by(OwnerEstimate.number.desc()).limit(1))


def save(s, deal, data):
    v.fields(data, {"version", "inputs"})
    packet = calculate(data.get("inputs"))
    prior = latest(s, deal.id)
    if prior and prior.packet == packet:
        raise v.SalesError("These assumptions already match the latest version.")
    row = OwnerEstimate(deal_id=deal.id, number=prior.number + 1 if prior else 1, packet=packet,
                        prepared_by=s.actor_name, prepared_at=s.now)
    s.db.add(row)
    s.changed(deal)
    s.log(deal, "estimate_prepared", f"Prepared version {row.number} for management review.")
    return {"number": row.number}


def approve(s, deal, data):
    s.require_manager()
    v.fields(data, {"version", "number"})
    row = latest(s, deal.id)
    if not row or row.number != v.integer(data.get("number"), "Version") or row.approved_at:
        raise v.SalesError("Only the latest unapproved version can be approved.", 409)
    if row.packet != calculate(row.packet["inputs"]):
        raise v.SalesError("The calculation has changed. Prepare a new version for review.", 409)
    row.approved_by, row.approved_at = s.actor_name, s.now
    s.changed(deal)
    s.log(deal, "estimate_approved", f"Approved pricing and terms for version {row.number}.")
    return {"number": row.number}
