#!/usr/bin/env python3
"""Run Online-Mind2Web subset tasks with Claude Code (sonnet) on one browser lane. usage: run_cc.py <lane> <task numbers...|all> [--par N]"""
import json, os, subprocess, sys, threading, time, concurrent.futures as cf
B = os.path.dirname(os.path.abspath(__file__))
TASKS = {t['n']: t for t in json.load(open(f'{B}/tasks.json'))}
import shutil; CLAUDE = shutil.which('claude')
PROMPT = open(f'{B}/prompt.txt').read()
MODEL = os.environ.get('BENCH_MODEL', 'claude-sonnet-5-5')  # full id, resolved from the stream-json init event (2026-12-06); 11-29 used the alias 'sonnet'
# Claude subscription only: never an API key in a run's environment, and no parent-session variables
DROP = ('ANTHROPIC_', 'OPENAI_', 'CLAUDE_CODE_SESSION', 'CLAUDE_CODE_CHILD', 'CLAUDE_CODE_MESSAGING', 'CLAUDE_CODE_PLUGIN_DIRS')
def clean_env(extra):
    e = {k: v for k, v in os.environ.items() if not k.startswith(DROP) and k not in ('CLAUDE_API_KEY', 'API_KEY')}
    e.update(extra); e['MCP_TOOL_TIMEOUT'] = '300000'; return e
def lane_args(lane):
    if lane == 'playwright':
        return ['--mcp-config', f'{B}/pw-mcp.json', '--strict-mcp-config', '--allowedTools', 'mcp__playwright', '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task'], {}
    if lane == 'ego':
        sp = 'You drive the browser only with the shell command `ego-bench` (ego-browser bound to this benchmark\'s browser). Never call ego-browser directly. Usage guide:\n\n' + open(f'{B}/ego-guide-bench.md').read()
        return ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--permission-mode', 'bypassPermissions', '--disallowedTools', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'Edit', 'Write', '--append-system-prompt', sp], {'PATH': f'{B}/bin:' + ':'.join(x for x in os.environ['PATH'].split(':') if '.local/bin' not in x)}
    if lane == 'aside':
        sp = 'You drive the browser only with the aside repl tool (Aside browser, incognito window). Usage guide:\n\n' + open(f'{B}/aside-repl-guide.md').read()
        return ['--mcp-config', f'{B}/aside-mcp.json', '--strict-mcp-config', '--allowedTools', 'mcp__aside__repl', 'Read', '--disallowedTools', 'mcp__aside__exec', 'Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task', '--append-system-prompt', sp], {}
    if lane.startswith('trina-local'):
        return ['--mcp-config', json.loads(os.environ['TRINA_LOCAL_CFGS'])[lane] if os.environ.get('TRINA_LOCAL_CFGS') else os.environ['TRINA_LOCAL_CFG'], '--strict-mcp-config', '--allowedTools', 'mcp__trina-chrome', '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task'], {}
    if lane.startswith('trina'):
        return ['--mcp-config', os.environ['TRINA_MCP_CFG'], '--strict-mcp-config', '--allowedTools', 'mcp__trina', '--disallowedTools', 'Bash', 'WebFetch', 'WebSearch', 'Agent', 'Task'], {}
    raise SystemExit('lane?')
def run(lane, n, timeout=600):
    t = TASKS[n]; out = f'{B}/runs/{lane}/{n:02d}'; os.makedirs(out, exist_ok=True)
    prompt = PROMPT.format(website=t['website'], task=t['task'])
    args, env = lane_args(lane)
    cmd = [CLAUDE, '-p', prompt, '--model', MODEL, '--output-format', 'stream-json', '--verbose', '--setting-sources', 'local', *args]
    t0 = time.time(); timed_out = False
    with open(f'{out}/stream.jsonl', 'w') as so, open(f'{out}/stderr.txt', 'w') as se:
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=se, cwd=f'{B}/cwd', env=clean_env(env), text=True, bufsize=1)
        def pump():  # copy stdout line by line, adding the arrival time `_t` (seconds since the start) to each JSON event
            for line in p.stdout:
                try: e = json.loads(line); e['_t'] = round(time.time() - t0, 3); line = json.dumps(e) + '\n'
                except Exception: pass
                so.write(line); so.flush()
        th = threading.Thread(target=pump, daemon=True); th.start()
        try: p.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            timed_out = True; p.terminate()
            try: p.wait(20)
            except subprocess.TimeoutExpired: p.kill()
        th.join(10)
    wall = time.time() - t0
    json.dump(summarize(f'{out}/stream.jsonl', wall, timed_out), open(f'{out}/summary.json', 'w'), indent=1)
    return n
FULL = 'The page now (outline as read_page gives it'
DELTA = 'The page now: the same page as in the last outline'
SAME = 'The page now: no change'
ACTION_CAP_S = 1.5
def summarize(path, wall, timed_out):
    tools = 0; errs = 0; final = ''; res = {}; model = None
    sent = {}; c = dict(action_calls=0, action_slow=0, action_timed=0, chars_full=0, chars_delta=0, chars_same=0, chars_other=0, results_full=0, results_delta=0, results_same=0, results_other=0)
    for line in open(path):
        try: e = json.loads(line)
        except Exception: continue
        if e.get('type') == 'system' and e.get('subtype') == 'init': model = e.get('model')
        if e.get('type') == 'assistant':
            for b in e['message'].get('content', []):
                if b.get('type') == 'tool_use':
                    tools += 1; sent[b['id']] = (b['name'], b.get('input') or {}, e.get('_t'))
                if b.get('type') == 'text': final = b['text']
        if e.get('type') == 'user':
            for b in (e.get('message', {}).get('content') or []):
                if isinstance(b, dict) and b.get('type') == 'tool_result':
                    if b.get('is_error'): errs += 1
                    name, inp, t0 = sent.get(b.get('tool_use_id'), ('', {}, None))
                    if not name.startswith('mcp__trina-chrome__'): continue
                    cc = b.get('content'); txt = cc if isinstance(cc, str) else ' '.join(x.get('text', '') for x in (cc or []) if isinstance(x, dict) and x.get('type') == 'text')
                    short = name.split('__')[-1]
                    if short in ('form_input', 'navigate') or (short == 'computer' and inp.get('action') not in ('screenshot', 'zoom', 'wait', None)):
                        c['action_calls'] += 1
                        if t0 is not None and e.get('_t') is not None:
                            c['action_timed'] += 1; c['action_slow'] += (e['_t'] - t0) >= ACTION_CAP_S
                    k = 'full' if FULL in txt else 'same' if SAME in txt else 'delta' if DELTA in txt else 'other'
                    c['chars_' + k] += len(txt); c['results_' + k] += 1
        if e.get('type') == 'result': res = e
    u = res.get('usage', {})
    out = {'model': model, 'wall_s': round(wall, 1), 'timed_out': timed_out, 'tool_calls': tools, 'tool_errors': errs, 'turns': res.get('num_turns'), 'cost_usd': res.get('total_cost_usd'),
            'input_tokens': (u.get('input_tokens', 0) + u.get('cache_read_input_tokens', 0) + u.get('cache_creation_input_tokens', 0)), 'output_tokens': u.get('output_tokens'), 'final': res.get('result') or final, 'is_error': res.get('is_error')}
    if any(c.values()): out['counters'] = c
    return out
if __name__ == '__main__':
    lane = sys.argv[1]; par = 1; nums = []
    a = sys.argv[2:]
    if '--par' in a: i = a.index('--par'); par = int(a[i+1]); a = a[:i] + a[i+2:]
    nums = sorted(TASKS) if a == ['all'] else [int(x) for x in a]
    nums = [n for n in nums if not os.path.exists(f'{B}/runs/{lane}/{n:02d}/summary.json')]
    with cf.ThreadPoolExecutor(par) as ex:
        for n in ex.map(lambda n: run(lane, n), nums): print(lane, n, 'done', flush=True)
