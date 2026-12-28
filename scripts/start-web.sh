#!/bin/bash
set -eu
export SLIDEPILOT_PORT=4321
node apps/slidepilot/dist/server.js &
ppt_pid=$!
node apps/web/server.js &
web_pid=$!
trap 'kill "$ppt_pid" "$web_pid" 2>/dev/null || true' EXIT
trap 'exit 0' TERM INT
wait -n "$ppt_pid" "$web_pid"
