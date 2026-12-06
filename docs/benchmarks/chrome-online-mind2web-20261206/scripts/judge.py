#!/usr/bin/env python3
"""Judge runs, Online-Mind2Web style (key points + trajectory). usage: judge.py <claude|codex> <lane...> [--par N]"""
import json, os, re, shutil, subprocess, sys, concurrent.futures as cf
B = os.path.dirname(os.path.abspath(__file__))
TASKS = {t['n']: t for t in json.load(open(f'{B}/tasks.json'))}
CLAUDE = shutil.which('claude'); CODEX = shutil.which('codex')
JUDGE_MODEL = {'claude': os.environ.get('JUDGE_OPUS', 'claude-opus-5-5'), 'sonnet': os.environ.get('JUDGE_SONNET', 'claude-sonnet-5-5')}  # full ids (11-29 used the aliases opus / sonnet)
ENV = {k: v for k, v in os.environ.items() if not k.startswith(('ANTHROPIC_', 'OPENAI_', 'CLAUDE_CODE_SESSION', 'CLAUDE_CODE_CHILD', 'CLAUDE_CODE_MESSAGING', 'CLAUDE_CODE_PLUGIN_DIRS'))}
RUBRIC = """You are an expert evaluator of web agents, following the Online-Mind2Web WebJudge method.
Task: {task}
Start website: {website}

Step 1: list the key points the task requires (every filter, sort, constraint and target page it names; e.g. "under $20", "5-star rating", "size large", "sorted by most viewed").
Step 2: read the agent's action trace and final answer. Decide whether EVERY key point was actually satisfied on the website (filters really applied, the right item/page really reached or shown). Answers from memory, guesses, or results that ignore a constraint are failures. If the site blocked the agent (captcha, access denied) and it could not finish, that is a failure. Stopping before a sign-in, purchase or personal-data submission is fine when everything before that point was done. Do not punish an agent for not clicking a final "submit"/"buy" button.
Reply with ONLY a JSON object: {{"key_points": [...], "verdict": "success" or "failure", "blocked": true/false (site blocked it with captcha/access denied), "reason": "<one or two sentences>"}}

=== Agent trace (tool calls with inputs and truncated results) ===
{trace}

=== Final answer ===
{final}
"""
def trace_of(lane, n):
    rows = []; final = ''
    mp = f'{B}/runs/{lane}/{n:02d}/message.json'
    if os.path.exists(mp):
        m = json.load(open(mp))
        for st in m.get('steps', []): rows.append('STEP ' + (st.get('tool') or st.get('kind') or '') + ' ' + st.get('label', '')[:400] + (' ' + str(st.get('detail') or st.get('output') or '')[:600] if (st.get('detail') or st.get('output')) else ''))
        return '\n'.join(rows) + '\n(note: this agent trace has only step summaries, not raw tool output)', m.get('content', '')
    for line in open(f'{B}/runs/{lane}/{n:02d}/stream.jsonl'):
        try: e = json.loads(line)
        except Exception: continue
        if e.get('type') == 'assistant':
            for c in e['message'].get('content', []):
                if c.get('type') == 'tool_use': rows.append('CALL ' + c['name'].split('__')[-1] + ' ' + json.dumps(c.get('input'))[:700])
                if c.get('type') == 'text' and c['text'].strip(): rows.append('SAY ' + c['text'][:500])
        if e.get('type') == 'user':
            for c in (e.get('message', {}).get('content') or []):
                if isinstance(c, dict) and c.get('type') == 'tool_result':
                    cc = c.get('content'); txt = ''
                    if isinstance(cc, str): txt = cc
                    elif isinstance(cc, list): txt = ' '.join(x.get('text', '[screenshot]') if x.get('type') == 'text' else '[screenshot]' for x in cc)
                    rows.append(('ERROR ' if c.get('is_error') else 'RESULT ') + txt[:900])
        if e.get('type') == 'result': final = e.get('result') or final
    t = '\n'.join(rows)
    if len(t) > 60000: t = t[:15000] + '\n...[middle omitted]...\n' + t[-45000:]
    return t, final
def ask(judge, prompt):
    if judge in ('claude', 'sonnet'):
        r = subprocess.run([CLAUDE, '-p', '--model', JUDGE_MODEL[judge], '--setting-sources', 'local', '--strict-mcp-config', '--tools', ''], input=prompt, capture_output=True, text=True, cwd=f'{B}/cwd', timeout=600, env=ENV)
        return r.stdout
    r = subprocess.run([CODEX, 'exec', '--skip-git-repo-check', '--sandbox', 'read-only', '-'], input=prompt, capture_output=True, text=True, cwd=f'{B}/cwd', timeout=600)
    return r.stdout
def one(judge, lane, n):
    out = f'{B}/runs/{lane}/{n:02d}/judge-{judge}.json'
    if os.path.exists(out) or not os.path.exists(f'{B}/runs/{lane}/{n:02d}/summary.json'): return
    t = TASKS[n]; trace, final = trace_of(lane, n)
    raw = ask(judge, RUBRIC.format(task=t['task'], website=t['website'], trace=trace or '(no tool calls)', final=final or '(no final answer)'))
    m = re.findall(r'\{.*\}', raw, re.S)
    try: v = json.loads(m[-1])
    except Exception:
        try: v = json.loads(re.search(r'\{[^{}]*"verdict"[^{}]*\}', raw, re.S).group(0))
        except Exception: v = {'verdict': 'unparsed', 'raw': raw[-2000:]}
    json.dump(v, open(out, 'w'), indent=1)
if __name__ == '__main__':
    a = sys.argv[1:]; par = 4
    if '--par' in a: i = a.index('--par'); par = int(a[i+1]); a = a[:i] + a[i+2:]
    judge, lanes = a[0], a[1:]
    jobs = [(l, n) for l in lanes for n in sorted(TASKS)]
    with cf.ThreadPoolExecutor(par) as ex: list(ex.map(lambda x: one(judge, *x), jobs))
    print('judged', judge, lanes)
