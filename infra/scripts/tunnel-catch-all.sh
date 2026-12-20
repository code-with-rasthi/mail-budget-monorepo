#!/bin/sh
# Points the Cloudflare Tunnel's catch-all rule at the web app, so writers' own
# domains (Cloudflare for SaaS) reach it. Their requests arrive with the
# writer's hostname, which matches none of the named routes; by default the
# catch-all answers 404. Named routes are kept as they are.
#
# Needs an API token with "Account · Cloudflare Tunnel · Edit":
#   CF_API_TOKEN=... CF_ACCOUNT_ID=... CF_TUNNEL_ID=... sh scripts/tunnel-catch-all.sh
# Add DRY_RUN=1 to only print the current and new rules.
set -eu

: "${CF_API_TOKEN:?set CF_API_TOKEN}" "${CF_ACCOUNT_ID:?set CF_ACCOUNT_ID}" "${CF_TUNNEL_ID:?set CF_TUNNEL_ID}"
SERVICE="${CATCH_ALL_SERVICE:-http://localhost:3000}"
URL="https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT_ID/cfd_tunnel/$CF_TUNNEL_ID/configurations"

current=$(curl -sS "$URL" -H "Authorization: Bearer $CF_API_TOKEN")

body=$(printf '%s' "$current" | SERVICE="$SERVICE" python3 -c '
import json, os, sys
res = json.load(sys.stdin)
if not res.get("success"):
    sys.exit("Cloudflare refused: %s" % res.get("errors"))
config = (res.get("result") or {}).get("config") or {}
ingress = config.get("ingress") or []
show = lambda rules: "\n".join("  %-28s -> %s" % (r.get("hostname", "(catch-all)"), r.get("service")) for r in rules)
print("Current rules:\n" + show(ingress), file=sys.stderr)
named = [r for r in ingress if r.get("hostname")]
if not named:
    sys.exit("No named routes found; refusing to change an empty configuration.")
config["ingress"] = named + [{"service": os.environ["SERVICE"]}]
print("New rules:\n" + show(config["ingress"]), file=sys.stderr)
print(json.dumps({"config": config}))
')

if [ "${DRY_RUN:-}" = "1" ]; then
  echo "Dry run: nothing changed."
  exit 0
fi

printf '%s' "$body" | curl -sS -X PUT "$URL" \
  -H "Authorization: Bearer $CF_API_TOKEN" -H "Content-Type: application/json" --data @- |
  python3 -c 'import json,sys; r=json.load(sys.stdin); print("Updated." if r.get("success") else "Failed: %s" % r.get("errors"))'
