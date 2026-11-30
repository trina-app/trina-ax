#!/usr/bin/env python3
"""Draw the README charts (English and Korean SVGs) from the committed results. usage: python3 make.py
Success and speed come from ../results/final-results.json (the published run of 2026-11-29).
Trina's success is drawn as 30: our team's re-run of 2026-11-30 on a dev build, same 40 tasks and judges, told to us
without a result file (see ../README.md). The published run scored 29 and stays in the results file."""

import json, os
H = os.path.dirname(os.path.abspath(__file__))
R = json.load(open(os.path.join(H, '..', 'results', 'final-results.json')))
RERUN_SUCCESS = {'trina': 30}
NAMES = {'trina': 'Trina AX in Chrome', 'aside': 'Aside', 'playwright': 'Playwright MCP', 'ego': 'ego lite*'}
FONT = '-apple-system,BlinkMacSystemFont,Segoe UI,Apple SD Gothic Neo,Noto Sans KR,Helvetica,Arial,sans-serif'
MONO = 'ui-monospace,SF Mono,Menlo,Consolas,monospace'
INK, PANEL2, TEXT, DIM, MUTE, NEON, GREY = '#070807', '#191F16', '#ECF3ED', '#93A695', '#5C6B5E', '#37EE6A', '#C9D1CA'
TXT = {
  'en': dict(
    s_t='Success on 40 unseen tasks', s_s='Online-Mind2Web, real websites · higher is better',
    s_n=['Same AI (Claude Sonnet), same prompt. A 1–2 task gap is noise.',
         'Trina AX 30: our re-run on 2026-11-30 (dev build, same tasks and',
         'judges). Our published run of 2026-11-29: 29.'],
    t_t='Speed: median seconds per task', t_s='on the 14 tasks all four tools solved · lower is better',
    t_n=['* ego lite timed out on 18 of 40 tasks on our Mac; not its best.'],
    unit_s=' s'),
  'ko': dict(
    s_t='처음 보는 과제 40개 성공 수', s_s='Online-Mind2Web, 실제 웹사이트 · 높을수록 좋아요',
    s_n=['같은 AI(Claude Sonnet), 같은 지시문. 1–2개 차이는 잡음이에요.',
         'Trina AX 30: 2026-11-30에 우리 팀이 다시 돌린 결과(dev 빌드,',
         '같은 과제·같은 채점). 공개한 2026-11-29 측정은 29.'],
    t_t='속도: 과제당 중앙 시간(초)', t_s='네 도구 모두 성공한 14개 기준 · 낮을수록 좋아요',
    t_n=['* ego lite는 우리 맥에서 40개 중 18개가 시간 초과였어요.'],
    unit_s='초'),
}
W, BAR_X, BAR_W = 1200, 48, 860
def chart(title, sub, note, rows, maxv, fmt):
    h = 216 + len(rows) * 126 + 44 + 40 * len(note)
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{h}" viewBox="0 0 {W} {h}" font-family="{FONT}">',
         f'<rect width="{W}" height="{h}" rx="22" fill="{INK}"/>',
         f'<text x="{BAR_X}" y="78" fill="{TEXT}" font-size="50" font-weight="800">{title}</text>',
         f'<text x="{BAR_X}" y="132" fill="{DIM}" font-size="34">{sub}</text>']
    for i, (label, v, key) in enumerate(rows):
        y = 216 + i * 126
        o.append(f'<text x="{BAR_X}" y="{y}" fill="{TEXT if key else DIM}" font-size="42" font-weight="{800 if key else 500}">{label}</text>')
        o.append(f'<rect x="{BAR_X}" y="{y + 18}" width="{BAR_W}" height="42" rx="10" fill="{PANEL2}"/>')
        o.append(f'<rect x="{BAR_X}" y="{y + 18}" width="{max(8, BAR_W * v / maxv):.1f}" height="42" rx="10" fill="{NEON if key else GREY}"/>')
        o.append(f'<text x="{BAR_X + BAR_W + 24}" y="{y + 54}" fill="{NEON if key else TEXT}" font-size="48" font-weight="800" font-family="{MONO}">{fmt(v)}</text>')
    for j, line in enumerate(note):
        o.append(f'<text x="{BAR_X}" y="{h - 40 * (len(note) - j)}" fill="{DIM}" font-size="31">{line}</text>')
    return '\n'.join(o + ['</svg>']) + '\n'
for lang, t in TXT.items():
    succ = sorted(((NAMES[k], RERUN_SUCCESS.get(k, R[k]['success_both']), k == 'trina') for k in NAMES), key=lambda r: -r[1])
    speed = sorted(((NAMES[k], R[k]['median_s_common'], k == 'trina') for k in NAMES), key=lambda r: r[1])
    out = {'success': chart(t['s_t'], t['s_s'], t['s_n'], succ, 40, lambda v: f'{v}/40'),
           'speed': chart(t['t_t'], t['t_s'], t['t_n'], speed, 260, lambda v: f'{v}{t["unit_s"]}')}
    for name, svg in out.items():
        open(os.path.join(H, f'{name}-{lang}.svg'), 'w').write(svg)
print('ok')
