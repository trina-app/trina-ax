#!/usr/bin/env python3
"""The lanes in BENCH_LANES at the same time, same task order, 3 at once per lane (12 Claude sessions), 10 min per task."""
import sys, os, threading, queue, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run_cc
os.environ['TRINA_MCP_CFG'] = os.environ.get('TRINA_MCP_CFG') or run_cc.B + '/trina-mcp.json'
LANES = os.environ.get('BENCH_LANES', 'trina-local,trina,aside,ego,playwright').split(','); PAR = 3
order = sorted(run_cc.TASKS)
def lane_worker(lane, q):
    while True:
        try: n = q.get_nowait()
        except queue.Empty: return
        if os.path.exists(f'{run_cc.B}/runs/{lane}/{n:02d}/summary.json'): continue
        try: run_cc.run(lane, n); print(time.strftime('%H:%M:%S'), lane, n, 'done', flush=True)
        except Exception as e: print(lane, n, 'ERROR', e, flush=True)
ts = []
for lane in LANES:
    q = queue.Queue(); [q.put(n) for n in order]
    for _ in range(PAR): t = threading.Thread(target=lane_worker, args=(lane, q)); t.start(); ts.append(t)
for t in ts: t.join()
print('ALL DONE', flush=True)
