import json, collections
R=[json.loads(l) for l in open('results.jsonl')]
def cls(t):
    if t.startswith('mcp__trina-chrome') or t.startswith('mcp__trina_chrome'): return 'trina'
    if t in ('WebFetch','WebSearch','web_search'): return 'web'
    if t.startswith('mcp__codex_apps'): return 'account-app'
    if t.startswith('shell:'): return 'shell'
    return 'other:'+t
SKIP=('Skill','ToolSearch','TodoWrite')
def first(r):
    for t in r['tools']:
        if t in SKIP: continue
        if t.startswith('shell:') and 'cat ' in t: continue  # Codex reading the skill file
        return cls(t)
    return 'none'
tab=collections.defaultdict(collections.Counter); ext=collections.defaultdict(list)
for r in R:
    k=(r['agent'],r['arm'],r['kind']); tab[k][first(r)]+=1
    ext[k].append(sum(1 for t in r['tools'] if t.startswith(('mcp__trina','mcp__trina_')) and ('screenshot' in t)))
for k in sorted(tab): print(k, dict(tab[k]), 'n=',sum(tab[k].values()))
print('models', collections.Counter((r['agent'],r['model']) for r in R))
print('skill read', collections.Counter((r['agent'],r['arm'],r['skill_read']) for r in R))
# per prompt trina-first, signed
for a in ('claude','codex'):
  for arm in ('none','skill'):
    print(a,arm,[sum(1 for r in R if r['agent']==a and r['arm']==arm and r['prompt']==i and first(r)=='trina') for i in range(12)])
