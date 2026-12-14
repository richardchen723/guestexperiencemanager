#!/bin/zsh
# Optional Mac launcher for the sample-only preview. Starts no shared services.
set -eu
cd "${0:A:h:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
url=http://127.0.0.1:5279/sales/agent
if [[ "${EH_OWNER_SALES_PREVIEW:-0}" == "1" ]]; then
    url=http://127.0.0.1:5281/sales/
fi
if curl --silent --fail --max-time 3 "$url" | grep -Eq 'Sample owners|ws-example'; then
    echo "The sales preview is already running at $url"
    exit 0
fi
common=$(git rev-parse --path-format=absolute --git-common-dir)
python="${common:h}/.venv/bin/python"
if [[ ! -x "$python" ]]; then
    echo "The Cotton Candy virtual environment is missing."
    exit 1
fi
for cmd in initdb pg_ctl createdb; do
    command -v "$cmd" > /dev/null || { echo "PostgreSQL tools are missing."; exit 1; }
done
temp=$(mktemp -d /tmp/eh-sales-preview.XXXXXXXX)
port=$("$python" -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
initdb -A trust --no-locale -E UTF8 -D "$temp/data" > "$temp/init.log"
pg_ctl -D "$temp/data" -l "$temp/postgres.log" -o "-k $temp -h 127.0.0.1 -p $port" start
function stop_sales_preview_database() {
    pg_ctl -D "$temp/data" -m fast stop
}
trap stop_sales_preview_database EXIT
createdb -h 127.0.0.1 -p "$port" codex_sales_preview_eh
export SALES_PREVIEW_DATABASE_URL="postgresql://127.0.0.1:$port/codex_sales_preview_eh"
echo "Open $url in your browser. Press Control-C here to stop the preview."
"$python" -m scripts.preview_sales_agent
