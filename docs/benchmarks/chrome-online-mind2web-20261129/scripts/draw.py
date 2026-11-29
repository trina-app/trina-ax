#!/usr/bin/env python3
"""Second draw (2026-11-29): two NEW 40-task sets from Online-Mind2Web, disjoint by task AND website from bench/ (30) and heldout/ (40),
and site-disjoint from each other: DIAGNOSIS (for finding causes) and FINAL (untouched until the final run).
Stratified 11 easy / 18 medium / 11 hard each. Only 100 tasks on 75 sites remain, so a set may hold up to 4 tasks of one site
(the earlier draws had one per site). Sites are split between the sets by a seeded shuffle; attempt k uses seed SEED#k, the
first attempt where both sets can meet the quotas wins. The FINAL file is written without printing its contents.
usage: draw2.py <om2w results dir> <bench tasks.json> <heldout tasks.json> <out dir>"""
import json, os, sys, random, hashlib
src, b, h, out = sys.argv[1:5]
SEED = 'om2w-diag-final-20261129'
QUOTA = {'easy': 11, 'medium': 18, 'hard': 11}
host = lambda u: u.split('//')[-1].split('/')[0].removeprefix('www.')
O = json.load(open(b)) + json.load(open(h)); ids = {t['task_id'] for t in O}; sites = {host(t['website']) for t in O}
pool = []
for d in sorted(os.listdir(src)):
    r = json.load(open(os.path.join(src, d, 'result.json')))
    if r['task_id'] in ids or host(r['website']) in sites: continue
    if r.get('graderVerdict') == 'impossible' or r.get('outcome') == 'impossible': continue
    pool.append(dict(task_id=r['task_id'], dir=d, level=r['level'], task=r['task'], website=r['website']))
pool.sort(key=lambda t: (t['level'], t['task_id'], t['dir']))
allsites = sorted({host(t['website']) for t in pool})
def pick(rng, group):
    got = []
    for lvl in ['easy', 'medium', 'hard']:
        cand = [t for t in pool if t['level'] == lvl and host(t['website']) in group]; rng.shuffle(cand)
        if len(cand) < QUOTA[lvl]: return None
        got += cand[:QUOTA[lvl]]
    return got
for k in range(10000):
    rng = random.Random(f'{SEED}#{k}'); s = allsites[:]; rng.shuffle(s)
    half = len(s) // 2
    F = pick(rng, set(s[:half])); D = pick(rng, set(s[half:]))
    if F and D: break
else: raise SystemExit('no split')
for S_ in (F, D):
    for i, t in enumerate(S_, 1): t['n'] = i
json.dump(F, open(os.path.join(out, 'final', 'tasks.json'), 'w'), indent=1)
json.dump(D, open(os.path.join(out, 'diag', 'tasks.json'), 'w'), indent=1)
hf = hashlib.sha256(open(os.path.join(out, 'final', 'tasks.json'), 'rb').read()).hexdigest()
hd = hashlib.sha256(open(os.path.join(out, 'diag', 'tasks.json'), 'rb').read()).hexdigest()
fs_, ds_ = {host(t['website']) for t in F}, {host(t['website']) for t in D}
assert not (fs_ & ds_) and not ({t['task_id'] for t in F} & {t['task_id'] for t in D})
print(f'seed={SEED}#{k} pool={len(pool)} sites={len(allsites)} final={len(F)} ({len(fs_)} sites) sha256={hf}')
print(f'diag={len(D)} ({len(ds_)} sites) sha256={hd}')
