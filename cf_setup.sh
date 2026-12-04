#!/usr/bin/env bash
# Point kendrickbuilds.com.au at GitHub Pages, via the Cloudflare API.
#
# The token is read from ~/.config/cloudflare-token (mode 600). It is never
# passed on a command line, never echoed, and never written to a log.
#
# Records are created DNS-only (proxied:false) on purpose: GitHub has to be
# able to see them to verify the domain and issue its own Let's Encrypt cert.
# Turning the orange cloud on before that is the usual way this breaks.
set -euo pipefail

ZONE_NAME="kendrickbuilds.com.au"
TOKEN_FILE="${HOME}/.config/cloudflare-token"
PAGES_HOST="repubiique.github.io"
APEX_IPS=(185.199.108.153 185.199.109.153 185.199.110.153 185.199.111.153)

if [ ! -s "$TOKEN_FILE" ]; then
  echo "ERROR: no token at $TOKEN_FILE" >&2
  exit 1
fi
TOKEN="$(tr -d '\n\r' < "$TOKEN_FILE")"
BASE="https://api.cloudflare.com/client/v4"

api() {
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl -sS -X "$method" "${BASE}${path}" \
      -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" --data "$body"
  else
    curl -sS -X "$method" "${BASE}${path}" -H "Authorization: Bearer ${TOKEN}"
  fi
}

jqp() { python3 -c "import sys,json;d=json.load(sys.stdin);$1"; }

echo "== 1. token =="
api GET /user/tokens/verify | jqp 'print("token ok" if d.get("success") else d); sys.exit(0 if d.get("success") else 1)'

echo "== 2. zone =="
ZONE_ID="$(api GET "/zones?name=${ZONE_NAME}" | jqp 'r=d.get("result") or []; print(r[0]["id"] if r else "")')"
if [ -z "$ZONE_ID" ]; then
  echo "ERROR: ${ZONE_NAME} is not on this Cloudflare account yet." >&2
  echo "       Nameservers have to be switched at GoDaddy and the zone activated first." >&2
  exit 1
fi
echo "zone id ${ZONE_ID}"

rec_id() { # type name content -> id of the record with that EXACT content, or empty
  # Matching on type+name alone is wrong for the apex: there are four A records
  # and every upsert would hit the first one, so three of them never get made.
  api GET "/zones/${ZONE_ID}/dns_records?type=${1}&name=${2}&content=${3}" \
    | jqp 'r=d.get("result") or []; print(r[0]["id"] if r else "")'
}

upsert() { # type name content
  local type="$1" name="$2" content="$3" id
  id="$(rec_id "$type" "$name" "$content")"
  local payload
  payload="$(printf '{"type":"%s","name":"%s","content":"%s","ttl":1,"proxied":false}' "$type" "$name" "$content")"
  if [ -n "$id" ]; then
    api PUT "/zones/${ZONE_ID}/dns_records/${id}" "$payload" >/dev/null
    echo "  updated  ${type} ${name} -> ${content}"
  else
    api POST "/zones/${ZONE_ID}/dns_records" "$payload" >/dev/null
    echo "  created  ${type} ${name} -> ${content}"
  fi
}

echo "== 3. apex A records =="
for ip in "${APEX_IPS[@]}"; do upsert A "$ZONE_NAME" "$ip"; done

echo "== 4. www =="
upsert CNAME "www.${ZONE_NAME}" "$PAGES_HOST"

echo "== 5. remove stale apex A records =="
api GET "/zones/${ZONE_ID}/dns_records?type=A&name=${ZONE_NAME}" \
  | jqp 'print("\n".join(r["id"]+" "+r["content"] for r in (d.get("result") or [])))' \
  | while read -r rid content; do
      [ -z "$rid" ] && continue
      keep=0
      for ip in "${APEX_IPS[@]}"; do [ "$content" = "$ip" ] && keep=1; done
      if [ "$keep" = "0" ]; then
        api DELETE "/zones/${ZONE_ID}/dns_records/${rid}" >/dev/null
        echo "  deleted  A ${ZONE_NAME} -> ${content} (stale, e.g. a parking page)"
      fi
    done

echo "== 6. final state =="
api GET "/zones/${ZONE_ID}/dns_records?per_page=100" | python3 -c "
import sys, json
d = json.load(sys.stdin)
for r in (d.get('result') or []):
    print('  %-5s %-34s %-26s proxied=%s' % (r['type'], r['name'], r['content'], r['proxied']))
"

echo
echo "Next: set the custom domain on the GitHub Pages repo, then enforce HTTPS."
echo "  gh api -X PUT repos/RepubIique/kendrickbuilds/pages -f cname=kendrickbuilds.com.au"
echo "  gh api -X PUT repos/RepubIique/kendrickbuilds/pages -F https_enforced=true"
