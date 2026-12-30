#!/bin/sh
# Starts the local server and waits for it. Stop it with:
#   kill $(cat .cloudlake/dev.pid)
cd "$(dirname "$0")/../.."
nohup node scripts/dev.mjs --example > .dev-server.log 2>&1 &
mkdir -p .cloudlake && echo $! > .cloudlake/dev.pid
answers() {
  case $(curl -sk -o /dev/null -w '%{http_code}' -H "Host: $1" "https://127.0.0.1:8443$2") in 000 | 502) return 1 ;; esac
}
for _ in $(seq 120); do
  answers cloudlake-demo.localhost /v1/ping && answers example.localhost /site.css && exit 0
  sleep 0.5
done
cat .dev-server.log
exit 1
