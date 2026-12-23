#!/bin/sh
# Run from the checkout root. Optional second argument is an absolute CLI config.
set -eu
root=$PWD
browser=${1:-chrome}
case "$browser" in chrome|webkit) ;; *) exit 2 ;; esac
name="hotmix-levels-$$"
dir="$root/audit/output/runs/$(git rev-parse --short HEAD)/$browser"
mkdir -p "$dir"
cli=${PWCLI:-playwright-cli}
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4878 --strictPort > "$dir/vite.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || :; "$cli" -s:"$name" close >/dev/null 2>&1 || :' EXIT
cd "$dir"
if [ -n "${2:-}" ]; then
  "$cli" -s:"$name" open about:blank --config "$2" > session.log
else
  "$cli" -s:"$name" open about:blank --browser "$browser" > session.log
fi
kill -0 "$server"
"$cli" -s:"$name" run-code "$(cat "$root/audit/output/session.js")" > run.log
node --input-type=module <<'JS'
import { readFileSync, writeFileSync, statSync } from 'node:fs'
const log = readFileSync('run.log', 'utf8')
const data = log.split('### Result')[1]?.split('###')[0].trim()
if (!data) throw Error(log.slice(0, 700))
const report = JSON.parse(data)
if (report.results.length !== 42 || statSync('phrase.f32').size !== 159360 * 8) throw Error('Incomplete render')
writeFileSync('measurements.json', JSON.stringify(report, null, 2) + '\n')
console.table(report.results.filter(x => x.engine === 'synth' && x.rate === 48000).map(({input,...x})=>x))
JS
