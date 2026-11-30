#!/usr/bin/env python3
"""Run Online-Mind2Web subset tasks with Claude Code (sonnet) on one browser lane. usage: run_cc.py <lane> <task numbers...|all> [--par N]"""
import json, os, subprocess, sys, time, concurrent.futures as cf
B = os.path.dirname(os.path.abspath(__file__))
TASKS = {t['n']: t for t in json.load(open(f'{B}/tasks.json'))}
import shutil; CLAUDE = shutil.which('claude')
PROMPT = open(f'{B}/prompt.txt').read()
def lane_args(lane):
    if lane == 'playwright':
        return ['--mcp-config', f'{B}/pw-mcp.json', '--strict-mcp-config', '--allowedTools', 'mcp__playwright', '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task'], {}
    if lane == 'ego':
        sp = 'You drive the browser only with the shell command `ego-bench` (ego-browser bound to this benchmark\'s browser). Never call ego-browser directly. Usage guide:\n\n' + open(f'{B}/ego-guide-bench.md').read()
        return ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--permission-mode', 'bypassPermissions', '--disallowedTools', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Edit', 'Write', '--append-system-prompt', sp], {'PATH': f'{B}/bin:' + ':'.join(x for x in os.environ['PATH'].split(':') if '.local/bin' not in x)}
    if lane == 'aside':
        sp = 'You drive the browser only with the aside repl tool (Aside browser, incognito window). Usage guide:\n\n' + open(f'{B}/aside-repl-guide.md').read()
        return ['--mcp-config', f'{B}/aside-mcp.json', '--strict-mcp-config', '--allowedTools', 'mcp__aside__repl', 'Read', '--disallowedTools', 'mcp__aside__exec', 'Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task', '--append-system-prompt', sp], {}
    if lane.startswith('trina'):
        return ['--mcp-config', os.environ['TRINA_MCP_CFG'], '--strict-mcp-config', '--allowedTools', 'mcp__trina', '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task'], {}
    raise SystemExit('lane?')
def run(lane, n, timeout=600):
    t = TASKS[n]; out = f'{B}/runs/{lane}/{n:02d}'; os.makedirs(out, exist_ok=True)
    prompt = PROMPT.format(website=t['website'], task=t['task'])
    args, env = lane_args(lane)
    cmd = [CLAUDE, '-p', prompt, '--model', 'sonnet', '--output-format', 'stream-json', '--verbose', '--setting-sources', 'local', *args]
    t0 = time.time(); timed_out = False
    with open(f'{out}/stream.jsonl', 'w') as so, open(f'{out}/stderr.txt', 'w') as se:
        p = subprocess.Popen(cmd, stdout=so, stderr=se, cwd=f'{B}/cwd', env={**os.environ, **env, 'MCP_TOOL_TIMEOUT': '300000'})
        try: p.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True; p.terminate()
            try: p.wait(20)
            except subprocess.TimeoutExpired: p.kill()
    wall = time.time() - t0
    json.dump(summarize(f'{out}/stream.jsonl', wall, timed_out), open(f'{out}/summary.json', 'w'), indent=1)
    return n
def summarize(path, wall, timed_out):
    tools = 0; errs = 0; final = ''; res = {}
    for line in open(path):
        try: e = json.loads(line)
        except Exception: continue
        if e.get('type') == 'assistant':
            for c in e['message'].get('content', []):
                if c.get('type') == 'tool_use': tools += 1
                if c.get('type') == 'text': final = c['text']
        if e.get('type') == 'user':
            for c in (e.get('message', {}).get('content') or []):
                if isinstance(c, dict) and c.get('type') == 'tool_result' and c.get('is_error'): errs += 1
        if e.get('type') == 'result': res = e
    u = res.get('usage', {})
    return {'wall_s': round(wall, 1), 'timed_out': timed_out, 'tool_calls': tools, 'tool_errors': errs, 'turns': res.get('num_turns'), 'cost_usd': res.get('total_cost_usd'),
            'input_tokens': (u.get('input_tokens', 0) + u.get('cache_read_input_tokens', 0) + u.get('cache_creation_input_tokens', 0)), 'output_tokens': u.get('output_tokens'), 'final': res.get('result') or final, 'is_error': res.get('is_error')}
if __name__ == '__main__':
    lane = sys.argv[1]; par = 1; nums = []
    a = sys.argv[2:]
    if '--par' in a: i = a.index('--par'); par = int(a[i+1]); a = a[:i] + a[i+2:]
    nums = sorted(TASKS) if a == ['all'] else [int(x) for x in a]
    nums = [n for n in nums if not os.path.exists(f'{B}/runs/{lane}/{n:02d}/summary.json')]
    with cf.ThreadPoolExecutor(par) as ex:
        for n in ex.map(lambda n: run(lane, n), nums): print(lane, n, 'done', flush=True)
