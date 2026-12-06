#!/usr/bin/env python3
"""Totals only, from the trina-local stream files: latency of action calls (a) and kinds of tool results by size (b)."""
import json, glob, os, statistics as st
B = os.path.dirname(os.path.abspath(__file__))
FULL = 'The page now (outline as read_page gives it'; DELTA = 'The page now: the same page as in the last outline'; SAME = 'The page now: no change'
lat = {}; chars = {}; n = {}
for f in sorted(glob.glob(f"{B}/runs/{os.environ.get('LANE', 'trina-local')}/*/stream.jsonl")):
    sent = {}
    for line in open(f):
        try: e = json.loads(line)
        except Exception: continue
        if e.get('type') == 'assistant':
            for b in e['message'].get('content', []):
                if b.get('type') == 'tool_use': sent[b['id']] = (b['name'].split('__')[-1], b.get('input') or {}, e['_t'])
        if e.get('type') == 'user':
            for b in (e.get('message', {}).get('content') or []):
                if isinstance(b, dict) and b.get('type') == 'tool_result' and b.get('tool_use_id') in sent:
                    name, inp, t0 = sent[b['tool_use_id']]
                    cc = b.get('content'); txt = cc if isinstance(cc, str) else ' '.join(x.get('text', '') for x in (cc or []) if isinstance(x, dict) and x.get('type') == 'text')
                    kind = 'whole outline (action result)' if FULL in txt else 'change list' if (DELTA in txt or SAME in txt) else name
                    chars[kind] = chars.get(kind, 0) + len(txt); n[kind] = n.get(kind, 0) + 1
                    act = name in ('form_input', 'navigate') or (name == 'computer' and inp.get('action') not in ('screenshot', 'zoom', 'wait', None))
                    if act: lat.setdefault(name if name != 'computer' else 'computer:' + str(inp.get('action')), []).append(round(e['_t'] - t0, 2))
out = {'latency_s': {}, 'result_chars': dict(sorted(chars.items(), key=lambda kv: -kv[1])), 'result_count': n}
allv = [x for v in lat.values() for x in v]
def sm(v): return {'n': len(v), 'share_ge_1.5s': round(sum(x >= 1.5 for x in v) / len(v), 3), 'share_ge_3s': round(sum(x >= 3 for x in v) / len(v), 3), 'median_s': round(st.median(v), 2), 'p90_s': round(sorted(v)[int(len(v) * .9)], 2)}
out['latency_s']['all actions'] = sm(allv)
for k, v in sorted(lat.items(), key=lambda kv: -len(kv[1])): out['latency_s'][k] = sm(v)
tot = sum(chars.values()); out['total_result_chars'] = tot
out['share_of_chars'] = {k: round(v / tot, 3) for k, v in out['result_chars'].items()}
json.dump(out, open(os.environ.get('OUT', f'{B}/counters.json'), 'w'), indent=1); print(json.dumps(out, indent=1))
