#!/usr/bin/env python3
import json, os, statistics as st
B = os.path.dirname(os.path.abspath(__file__))
TASKS = {t['n']: t for t in json.load(open(f'{B}/tasks.json'))}
LANES = ['trina', 'aside', 'ego', 'playwright']
def load(lane):
    R = {}
    for n in TASKS:
        d = f'{B}/runs/{lane}/{n:02d}'
        if not os.path.exists(f'{d}/summary.json'): continue
        s = json.load(open(f'{d}/summary.json'))
        for j in ['claude', 'sonnet']:
            p = f'{d}/judge-{j}.json'; s['j_' + j] = json.load(open(p)) if os.path.exists(p) else None
        R[n] = s
    return R
ok = lambda s, j: bool(s.get('j_' + j)) and s['j_' + j].get('verdict') == 'success'
both = lambda s: ok(s, 'claude') and ok(s, 'sonnet')
D = {l: load(l) for l in LANES}
common = [n for n in TASKS if all(n in D[l] and both(D[l][n]) for l in LANES)]
out = {'common_solved': common}
for l in LANES:
    R = D[l]; med = lambda xs: round(st.median(xs), 1) if xs else None
    unparsed = sum(1 for s in R.values() for j in ['claude', 'sonnet'] if (s.get('j_' + j) or {}).get('verdict') not in ('success', 'failure'))
    out[l] = dict(n=len(R), success_both=sum(both(s) for s in R.values()), success_opus=sum(ok(s, 'claude') for s in R.values()), success_sonnet=sum(ok(s, 'sonnet') for s in R.values()),
        agree=sum(ok(s, 'claude') == ok(s, 'sonnet') for s in R.values()), unparsed=unparsed,
        by_level={L: f"{sum(both(R[k]) for k in R if TASKS[k]['level'] == L)}/{sum(1 for k in TASKS if TASKS[k]['level'] == L)}" for L in ['easy', 'medium', 'hard']},
        median_s=med([s['wall_s'] for s in R.values()]), median_s_solved=med([s['wall_s'] for s in R.values() if both(s)]), median_s_common=med([R[n]['wall_s'] for n in common]),
        median_steps=med([s['tool_calls'] for s in R.values() if s.get('tool_calls') is not None]), tool_errors=sum(s.get('tool_errors') or 0 for s in R.values()),
        timeouts=sum(1 for s in R.values() if s.get('timed_out')), blocked=sum(1 for s in R.values() if (s.get('j_claude') or {}).get('blocked')),
        cost=round(sum(s.get('cost_usd') or 0 for s in R.values()), 2),
        per_task={n: dict(ok=both(s), o=ok(s, 'claude'), s_=ok(s, 'sonnet'), s=s['wall_s'], why=(s.get('j_claude') or {}).get('reason', '')[:200]) for n, s in sorted(R.items())})
json.dump(out, open(f'{B}/results.json', 'w'), indent=1)
print('common solved', len(common))
for l in LANES: print(l, {k: v for k, v in out[l].items() if k != 'per_task'})
