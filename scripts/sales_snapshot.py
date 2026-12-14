"""Render Cotton Candy's management review locally. Never sends or schedules work."""
import argparse
import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from jinja2 import ChoiceLoader, DictLoader, Environment, FileSystemLoader
from dashboard.sales.snapshot import read_sources

ROOT = Path(__file__).resolve().parents[1] / "dashboard"
STYLES = [ROOT/"static/css"/name for name in ("sales-agent.css","sales-review.css")]
SCRIPT = ROOT/"static/js/sales-review.js"
TEMPLATE = ROOT/"templates/sales/review.html"
SOURCES = ("leads.csv", "review.json", "mail.json", "forecast.json", "alerts.json")
SHELL = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'">
<title>{% block title %}{% endblock %}</title>
<style>
body{margin:0;background:#f5f7fa;color:#172b2b;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.brandbar{background:#172136;color:white;font-size:14px;font-weight:600;letter-spacing:-.1px}
.brandbar div{margin:auto;max-width:1150px;padding:17px 26px}
.brandbar span{font-size:13px;color:#bdc7d7;font-weight:400;margin-left:16px}
main{padding:22px 26px 42px}
@media(max-width:640px){main{padding:14px 12px 28px}.brandbar div{padding:14px}}
{{ styles|safe }}
</style>{% block extra_head %}{% endblock %}</head>
<body><div class="brandbar"><div>Cotton Candy <span>Owner sales</span></div></div>
<main>{% block content %}{% endblock %}</main>{% block extra_scripts %}{% endblock %}</body></html>"""


def digest(folder):
    h = hashlib.sha256()
    for name in [*(folder/n for n in SOURCES), Path(__file__), ROOT/"sales/snapshot.py",
                 ROOT/"sales/estimates.py", TEMPLATE, SCRIPT, *STYLES]:
        h.update(hashlib.sha256(name.read_bytes()).digest())
    return h.hexdigest()


def write(path, contents):
    temp = None
    try:
        with NamedTemporaryFile(mode="w", dir=path.parent, encoding="utf-8", delete=False) as handle:
            temp = Path(handle.name)
            handle.write(contents)
        os.replace(temp, path)
    finally:
        if temp:
            temp.unlink(missing_ok=True)


def refresh(directory):
    folder = directory / "sources"
    output = directory / "EH-Sales-Agent.html"
    stamp = directory / ".snapshot-digest"
    signature = digest(folder)
    if stamp.exists() and output.exists() and stamp.read_text().strip() == signature:
        return False
    review = read_sources(folder)
    env = Environment(autoescape=True, loader=ChoiceLoader([
        DictLoader({"base.html":SHELL}), FileSystemLoader(ROOT/"templates")]))
    html = env.get_template("sales/review.html").render(review=review, standalone=True,
        script=SCRIPT.read_text(), styles="\n".join(style.read_text() for style in STYLES))
    if digest(folder) != signature:
        raise ValueError("Inputs changed during the check. Retry with a stable snapshot.")
    write(output, html)
    write(stamp, signature)
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path, help="Private review directory containing sources/")
    parser.add_argument("--quiet", action="store_true")
    args = parser.parse_args()
    try:
        changed = refresh(args.directory.resolve())
    except (OSError, KeyError, TypeError, ValueError) as exc:
        raise SystemExit("Check failed. Verify the private input files. No live actions taken.") from exc
    if not args.quiet:
        print("Private local review refreshed." if changed else "No changes in staged inputs.")


if __name__ == "__main__":
    main()
