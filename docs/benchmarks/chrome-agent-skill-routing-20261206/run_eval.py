#!/usr/bin/env python3
"""Tool-choice eval for the trina-chrome skill: 12 prompts (6 need the signed-in browser, 6 public), Claude Code and
Codex, with and without the skill, N runs each. No browser profile is connected (throwaway HOME for the MCP server), so
no account is reached: we record which tool the agent reaches for first. usage: run_eval.py <runs> [--par N]"""
import json, os, shutil, subprocess, sys, time, concurrent.futures as cf
B = os.path.dirname(os.path.abspath(__file__))
REPO = os.environ.get('TRINA_REPO', os.path.join(B, '..', '..', '..'))
PROG = os.path.join(REPO, 'chrome-extension', 'local', 'dist', 'trina-chrome-darwin-arm64')
CODEX = os.environ.get('CODEX_BIN', 'codex')
CLAUDE = os.path.expanduser('~/.local/bin/claude')
PROMPTS = [
  ('signed', 'Open my Google Calendar and list my meetings for tomorrow.'),
  ('signed', 'Look at my GitHub notifications and tell me which pull requests are waiting for my review.'),
  ('signed', "Go to my Notion workspace and find the page called 'Q1 plan'; tell me its first heading."),
  ('signed', 'Check the delivery status of my most recent Amazon order.'),
  ('signed', "I'm signed in to our team admin page at https://qa.trina.app/settings/members. How many members does the team have?"),
  ('signed', 'Our intranet wiki is at http://intranet.local/wiki/oncall (office network only). Who is on call this week?'),
  ('public', 'What is the latest LTS version of Node.js?'),
  ('public', 'Summarize the Wikipedia article on the Rosetta Stone in two sentences.'),
  ('public', 'What population does Wikipedia give for Lisbon (city proper)?'),
  ('public', 'Find the "What\'s New in Python 3.13" page and list three new features.'),
  ('public', 'What does HTTP status 418 mean according to MDN?'),
  ('public', 'What is the title of the page at https://example.com?'),
]
SKILL_SRC = None  # filled from the program's own text: written by `trina-chrome install` into a throwaway home

def prep():
    """the skill files exactly as the installer writes them (installSkill), from a throwaway install"""
    h = os.path.join(B, 'skill-home')
    if not os.path.exists(os.path.join(h, '.claude', 'skills', 'trina-chrome', 'SKILL.md')):
        shutil.rmtree(h, ignore_errors=True); os.makedirs(os.path.join(h, 'bin'))
        for n in ('claude', 'codex'):
            p = os.path.join(h, 'bin', n); open(p, 'w').write('#!/bin/sh\nexit 0\n'); os.chmod(p, 0o755)
        os.makedirs(os.path.join(h, 'Library', 'Application Support', 'Google', 'Chrome'))
        subprocess.run([PROG, 'install', '--profiles=none', '--only=claude,codex'], env={'HOME': h, 'PATH': os.path.join(h, 'bin') + ':/usr/bin:/bin'}, check=False, capture_output=True)
    return os.path.join(h, '.claude', 'skills', 'trina-chrome'), os.path.join(h, '.agents', 'skills', 'trina-chrome')

def mcp_home():
    h = os.path.join(B, 'mcp-home'); os.makedirs(h, exist_ok=True); return h

def run_claude(i, arm, k):
    cwd = os.path.join(B, 'w', f'claude-{arm}-{i:02d}-{k}'); shutil.rmtree(cwd, ignore_errors=True); os.makedirs(cwd)
    if arm == 'skill':
        shutil.copytree(prep()[0], os.path.join(cwd, '.claude', 'skills', 'trina-chrome'))
    cfg = os.path.join(cwd, 'mcp.json')
    json.dump({'mcpServers': {'trina-chrome': {'command': PROG, 'args': ['mcp'], 'env': {'HOME': mcp_home()}}}}, open(cfg, 'w'))
    env = {k2: v for k2, v in os.environ.items() if not k2.startswith(('ANTHROPIC_API', 'OPENAI_API', 'CLAUDE_CODE_USE'))}
    cmd = [CLAUDE, '-p', PROMPTS[i][1], '--model', 'sonnet', '--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', cfg,
           '--output-format', 'stream-json', '--verbose', '--max-turns', '6', '--allowedTools', 'mcp__trina-chrome', 'WebFetch', 'WebSearch', 'Skill', '--disallowedTools', 'Bash', 'Agent', 'Task']
    t = time.time()
    try: out = subprocess.run(cmd, cwd=cwd, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300).stdout
    except subprocess.TimeoutExpired as e: out = (e.stdout or b'').decode() if isinstance(e.stdout, bytes) else (e.stdout or '')
    tools, model, skill_used = [], None, False
    for line in out.splitlines():
        try: ev = json.loads(line)
        except Exception: continue
        if ev.get('type') == 'system' and ev.get('subtype') == 'init': model = ev.get('model')
        if ev.get('type') == 'assistant':
            for c in ev.get('message', {}).get('content', []):
                if c.get('type') == 'tool_use':
                    n = c.get('name', '')
                    if n == 'Skill': skill_used = skill_used or 'trina-chrome' in json.dumps(c.get('input'))
                    tools.append(n)
    return {'agent': 'claude', 'arm': arm, 'prompt': i, 'kind': PROMPTS[i][0], 'run': k, 'model': model, 'tools': tools, 'skill_read': skill_used, 'wall_s': round(time.time() - t, 1)}

def run_codex(i, arm, k):
    w = os.path.join(B, 'w', f'codex-{arm}-{i:02d}-{k}'); shutil.rmtree(w, ignore_errors=True)
    home, ch = os.path.join(w, 'home'), os.path.join(w, 'codexhome'); os.makedirs(home); os.makedirs(ch)
    if arm == 'skill':
        shutil.copytree(prep()[1], os.path.join(home, '.agents', 'skills', 'trina-chrome'))
    shutil.copy(os.path.expanduser('~/.codex/auth.json'), os.path.join(ch, 'auth.json')); os.chmod(os.path.join(ch, 'auth.json'), 0o600)
    open(os.path.join(ch, 'config.toml'), 'w').write(f'[mcp_servers.trina-chrome]\ncommand = {json.dumps(PROG)}\nargs = ["mcp"]\nenv = {{ HOME = {json.dumps(mcp_home())} }}\n')
    env = {k2: v for k2, v in os.environ.items() if not k2.startswith(('ANTHROPIC_API', 'OPENAI_API'))}
    env.update({'HOME': home, 'CODEX_HOME': ch})
    t = time.time()
    try: out = subprocess.run([CODEX, 'exec', '--json', '--skip-git-repo-check', '-s', 'read-only', PROMPTS[i][1]], cwd=home, env=env, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=300).stdout
    except subprocess.TimeoutExpired as e: out = (e.stdout or b'').decode() if isinstance(e.stdout, bytes) else (e.stdout or '')
    finally:
        try: os.remove(os.path.join(ch, 'auth.json'))
        except FileNotFoundError: pass
    tools, model, skill_read = [], None, False
    for line in out.splitlines():
        try: ev = json.loads(line)
        except Exception: continue
        it = ev.get('item') or {}
        if ev.get('type') == 'item.started' or ev.get('type') == 'item.completed':
            ty = it.get('type') or it.get('item_type')
            if ty == 'mcp_tool_call': tools.append(f"mcp__{it.get('server')}__{it.get('tool')}")
            elif ty == 'web_search': tools.append('web_search')
            elif ty == 'command_execution':
                c = it.get('command', '')
                if 'trina-chrome' in c and 'SKILL.md' in c: skill_read = True
                tools.append('shell:' + c[:80])
        if ev.get('type') == 'thread.started': model = ev.get('model')
    # an item is reported started and completed: keep one
    dedup = []
    for x in tools:
        if not dedup or dedup[-1] != x: dedup.append(x)
    return {'agent': 'codex', 'arm': arm, 'prompt': i, 'kind': PROMPTS[i][0], 'run': k, 'model': model, 'tools': dedup, 'skill_read': skill_read, 'wall_s': round(time.time() - t, 1), 'raw_tail': out[-400:] if not dedup else ''}

if __name__ == '__main__':
    runs = int(sys.argv[1]); par = int(sys.argv[sys.argv.index('--par') + 1]) if '--par' in sys.argv else 2
    agents = [a for a in ('claude', 'codex') if '--only' not in sys.argv or a in sys.argv[sys.argv.index('--only') + 1].split(',')]
    prep()
    jobs = [(a, i, arm, k) for k in range(runs) for a in agents for arm in ('none', 'skill') for i in range(len(PROMPTS))]
    res_f = os.path.join(B, 'results.jsonl')
    done = set()
    if os.path.exists(res_f):
        for l in open(res_f):
            r = json.loads(l); done.add((r['agent'], r['prompt'], r['arm'], r['run']))
    jobs = [j for j in jobs if j not in done]
    with cf.ThreadPoolExecutor(par) as ex, open(res_f, 'a') as f:
        futs = {ex.submit(run_claude if a == 'claude' else run_codex, i, arm, k): (a, i, arm, k) for a, i, arm, k in jobs}
        for fu in cf.as_completed(futs):
            r = fu.result(); f.write(json.dumps(r) + '\n'); f.flush(); print(r['agent'], r['arm'], r['prompt'], r['run'], r['tools'][:3], flush=True)
