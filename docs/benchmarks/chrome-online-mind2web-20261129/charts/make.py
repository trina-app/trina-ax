#!/usr/bin/env python3
"""Draw the README charts (English and Korean SVGs) from the committed results. usage: python3 make.py
Success and speed come from ../results/final-results.json; the cost chart's numbers are PR #810's diagnosis-set runs
(Trina before/after, mean of two runs each) and Aside's one run in ../results/diagnosis-results-before-810.json."""
import json, os
H = os.path.dirname(os.path.abspath(__file__))
R = json.load(open(os.path.join(H, '..', 'results', 'final-results.json')))
D = json.load(open(os.path.join(H, '..', 'results', 'diagnosis-results-before-810.json')))
NAMES = {'trina': 'Trina AX in Chrome', 'aside': 'Aside', 'playwright': 'Playwright MCP', 'ego': 'ego lite*'}
FONT = '-apple-system,BlinkMacSystemFont,Segoe UI,Apple SD Gothic Neo,Noto Sans KR,Helvetica,Arial,sans-serif'
MONO = 'ui-monospace,SF Mono,Menlo,Consolas,monospace'
INK, PANEL2, TEXT, DIM, MUTE, NEON, GREY = '#070807', '#191F16', '#ECF3ED', '#93A695', '#5C6B5E', '#37EE6A', '#C9D1CA'
TXT = {
  'en': dict(
    s_t='Success on 40 unseen tasks', s_s='Online-Mind2Web, real websites · higher is better',
    s_n='Same AI (Claude Sonnet), same prompt, same time. A 1–2 task gap is noise.',
    t_t='Speed: median seconds per task', t_s='on the 14 tasks all four tools solved · lower is better',
    t_n='* ego lite timed out on 18 of 40 tasks on our Mac; not its best.',
    c_t='Cost per 40 tasks, after PR #810', c_s='diagnosis set (40 other tasks), API prices · lower is better',
    c_n='Trina: mean of two runs each. Success unchanged within noise.',
    before='Trina, before #810', after='Trina, after #810', unit_s=' s'),
  'ko': dict(
    s_t='처음 보는 과제 40개 성공 수', s_s='Online-Mind2Web, 실제 웹사이트 · 높을수록 좋아요',
    s_n='같은 AI(Claude Sonnet), 같은 지시문, 같은 시각. 1–2개 차이는 잡음이에요.',
    t_t='속도: 과제당 중앙 시간(초)', t_s='네 도구 모두 성공한 14개 기준 · 낮을수록 좋아요',
    t_n='* ego lite는 우리 맥에서 40개 중 18개가 시간 초과였어요.',
    c_t='40개 비용, PR #810 뒤', c_s='진단 세트(다른 과제 40개), API 가격 · 낮을수록 좋아요',
    c_n='트리나는 두 번씩 돌린 평균이에요. 성공률은 차이 안에서 그대로예요.',
    before='트리나, #810 전', after='트리나, #810 뒤', unit_s='초'),
}
W, BAR_X, BAR_W = 1200, 48, 860
def chart(title, sub, note, rows, maxv, fmt):
    h = 200 + len(rows) * 118 + 70
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{h}" viewBox="0 0 {W} {h}" font-family="{FONT}">',
         f'<rect width="{W}" height="{h}" rx="22" fill="{INK}"/>',
         f'<text x="{BAR_X}" y="78" fill="{TEXT}" font-size="46" font-weight="800">{title}</text>',
         f'<text x="{BAR_X}" y="126" fill="{DIM}" font-size="28">{sub}</text>']
    for i, (label, v, key) in enumerate(rows):
        y = 200 + i * 118
        o.append(f'<text x="{BAR_X}" y="{y}" fill="{TEXT if key else DIM}" font-size="36" font-weight="{800 if key else 500}">{label}</text>')
        o.append(f'<rect x="{BAR_X}" y="{y + 18}" width="{BAR_W}" height="42" rx="10" fill="{PANEL2}"/>')
        o.append(f'<rect x="{BAR_X}" y="{y + 18}" width="{max(8, BAR_W * v / maxv):.1f}" height="42" rx="10" fill="{NEON if key else GREY}"/>')
        o.append(f'<text x="{BAR_X + BAR_W + 24}" y="{y + 54}" fill="{NEON if key else TEXT}" font-size="44" font-weight="800" font-family="{MONO}">{fmt(v)}</text>')
    o.append(f'<text x="{BAR_X}" y="{h - 40}" fill="{MUTE}" font-size="26">{note}</text>')
    return '\n'.join(o + ['</svg>']) + '\n'
for lang, t in TXT.items():
    succ = sorted(((NAMES[k], R[k]['success_both'], k == 'trina') for k in NAMES), key=lambda r: -r[1])
    speed = sorted(((NAMES[k], R[k]['median_s_common'], k == 'trina') for k in NAMES), key=lambda r: r[1])
    cost = [(t['before'], 9.00, False), (TXT[lang]['after'], 6.31, True), ('Aside', D['aside']['cost'], False)]
    out = {'success': chart(t['s_t'], t['s_s'], t['s_n'], succ, 40, lambda v: f'{v}/40'),
           'speed': chart(t['t_t'], t['t_s'], t['t_n'], speed, 260, lambda v: f'{v}{t["unit_s"]}'),
           'cost': chart(t['c_t'], t['c_s'], t['c_n'], cost, 10, lambda v: f'${v:.2f}')}
    for name, svg in out.items():
        open(os.path.join(H, f'{name}-{lang}.svg'), 'w').write(svg)
print('ok')
