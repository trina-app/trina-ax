#!/bin/sh
# usage: round.sh <n>   starts arm A and arm B (own Chrome + HOME), runs both lanes at once, stops the browsers
S=<work>
N=$1; T=$S/b0-tmp/r$N; mkdir -p $T/a $T/b
cd $S/b0-dev
LOCAL_DIST=$S/b0-dev/chrome-extension/local/dist bun tmp-b0/up.ts $T/a/state.json $T/a > $T/a/up.log 2>&1 &
LOCAL_DIST=$S/b1-dist bun tmp-b0/up.ts $T/b/state.json $T/b > $T/b/up.log 2>&1 &
i=0; while [ ! -f $T/a/state.json ] || [ ! -f $T/b/state.json ]; do sleep 2; i=$((i+1)); [ $i -gt 90 ] && echo "browser start failed" && exit 1; done
cd $S/b0-run
shasum -a 256 tasks.json > $T/sha.txt; date -u +%Y-%m-%dT%H:%M:%SZ > $T/started.txt
export TRINA_LOCAL_CFGS="{\"trina-local-a$N\":\"$T/a/trina-local-mcp.json\",\"trina-local-b$N\":\"$T/b/trina-local-mcp.json\"}"
BENCH_LANES=trina-local-a$N,trina-local-b$N python3 run_all.py > $T/run_all.log 2>&1
date -u +%Y-%m-%dT%H:%M:%SZ > $T/finished.txt
for x in a b; do python3 - $T/$x/state.json <<'PY'
import json,sys,os,signal
s=json.load(open(sys.argv[1]))
for k in ('pid','chromePid'):
    try: os.kill(s[k],signal.SIGTERM)
    except Exception: pass
PY
done
echo ROUND DONE >> $T/run_all.log
