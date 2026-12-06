#!/usr/bin/env python3
"""B1: arm A (dev program) against arm B (one turn per local session), two rounds. Totals and paired statistics only."""
import json, os, statistics as st
from math import comb
B = os.path.dirname(os.path.abspath(__file__))
TASKS = {t['n']: t for t in json.load(open(f'{B}/tasks.json'))}
def load(lane):
    R = {}
    for n in TASKS:
        d = f'{B}/runs/{lane}/{n:02d}'
        s = json.load(open(f'{d}/summary.json'))
        j = [json.load(open(f'{d}/judge-{x}.json')).get('verdict') == 'success' for x in ('claude', 'sonnet')]
        s['ok'] = all(j); s['ok_opus'], s['ok_sonnet'] = j; s['tok'] = (s['input_tokens'] or 0) + (s['output_tokens'] or 0); R[n] = s
    return R
def sign_p(w, l):  # two-sided exact sign test, ties left out
    n = w + l
    return 1.0 if n == 0 else min(1.0, 2 * sum(comb(n, k) for k in range(0, min(w, l) + 1)) / 2 ** n)
def med(x): return round(st.median(x), 1) if x else None
out = {}
runs = {a + str(r): load(f'trina-local-{a}{r}') for r in (1, 2) for a in 'ab'}
for k, R in runs.items():
    c = {x: sum((s.get('counters') or {}).get(x, 0) for s in R.values()) for x in ['action_calls', 'action_slow', 'chars_full', 'chars_delta', 'chars_same', 'chars_other', 'results_full', 'results_delta', 'results_same', 'results_other']}
    tot = c['chars_full'] + c['chars_delta'] + c['chars_same'] + c['chars_other']
    out[k] = dict(solved=sum(s['ok'] for s in R.values()), opus=sum(s['ok_opus'] for s in R.values()), sonnet=sum(s['ok_sonnet'] for s in R.values()),
        by_level={L: f"{sum(R[n]['ok'] for n in R if TASKS[n]['level'] == L)}/{sum(1 for n in TASKS if TASKS[n]['level'] == L)}" for L in ['easy', 'medium', 'hard']},
        median_s_all=med([s['wall_s'] for s in R.values()]), tokens_in=sum(s['input_tokens'] or 0 for s in R.values()), tokens_out=sum(s['output_tokens'] or 0 for s in R.values()),
        cost=round(sum(s['cost_usd'] or 0 for s in R.values()), 2), tool_calls=sum(s['tool_calls'] for s in R.values()), tool_errors=sum(s['tool_errors'] for s in R.values()),
        timeouts=sum(bool(s['timed_out']) for s in R.values()), models=sorted({s['model'] for s in R.values()}), counters=c,
        share_whole_outline=round(c['chars_full'] / tot, 3) if tot else None, share_change_list=round((c['chars_delta'] + c['chars_same']) / tot, 3) if tot else None,
        results_whole=c['results_full'], results_change=c['results_delta'] + c['results_same'], action_slow_share=round(c['action_slow'] / c['action_calls'], 3) if c['action_calls'] else None)
pair = {}
for r in (1, 2):
    A, Bm = runs[f'a{r}'], runs[f'b{r}']; both = sorted(n for n in TASKS if A[n]['ok'] and Bm[n]['ok'])
    d = {}
    for name, f in [('wall_s', lambda s: s['wall_s']), ('tokens', lambda s: s['tok']), ('cost_usd', lambda s: s['cost_usd']), ('tool_calls', lambda s: s['tool_calls'])]:
        red = [(f(A[n]) - f(Bm[n])) / f(A[n]) for n in both if f(A[n])]
        w = sum(f(Bm[n]) < f(A[n]) for n in both); l = sum(f(Bm[n]) > f(A[n]) for n in both)
        d[name] = dict(n=len(both), median_A=med([f(A[n]) for n in both]) if name != 'cost_usd' else round(st.median([f(A[n]) for n in both]), 3), median_B=med([f(Bm[n]) for n in both]) if name != 'cost_usd' else round(st.median([f(Bm[n]) for n in both]), 3),
            median_paired_reduction_pct=round(100 * st.median(red), 1) if red else None, B_lower=w, B_higher=l, sign_test_p=round(sign_p(w, l), 4))
    pair[f'round{r}'] = dict(tasks_both_solved=both, **d)
out['paired'] = pair
gap = abs(out['a1']['solved'] - out['a2']['solved'])
sd = [out['b%d' % r]['solved'] - out['a%d' % r]['solved'] for r in (1, 2)]
out['verdict_success'] = dict(A_gap=gap, B_minus_A=sd, better=all(x > gap and x > 0 for x in sd), worse=all(-x > gap and x < 0 for x in sd))
def v(name):
    ok = all(pair[f'round{r}'][name]['B_lower'] > pair[f'round{r}'][name]['B_higher'] and pair[f'round{r}'][name]['median_B'] < pair[f'round{r}'][name]['median_A'] and (pair[f'round{r}'][name]['median_paired_reduction_pct'] or 0) >= 10 and pair[f'round{r}'][name]['sign_test_p'] < 0.05 for r in (1, 2))
    bad = all(pair[f'round{r}'][name]['B_higher'] > pair[f'round{r}'][name]['B_lower'] and (pair[f'round{r}'][name]['median_paired_reduction_pct'] or 0) <= -10 and pair[f'round{r}'][name]['sign_test_p'] < 0.05 for r in (1, 2))
    return 'better' if ok else 'worse' if bad else 'no measurable change'
out['verdict'] = {'success': 'better' if out['verdict_success']['better'] else 'worse' if out['verdict_success']['worse'] else 'no measurable change', 'time': v('wall_s'), 'tokens': v('tokens'), 'cost': v('cost_usd')}
json.dump(out, open(os.environ.get('OUT', f'{B}/b1-results.json'), 'w'), indent=1); print(json.dumps(out, indent=1))
