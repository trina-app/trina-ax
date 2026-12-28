// The answer of `ask` / `ask_result` as a small page inside AI apps that support MCP Apps (the extension
// `io.modelcontextprotocol/ui`, spec 2026-01-26: github.com/modelcontextprotocol/ext-apps/specification/2026-01-26).
// The tools link it with `_meta.ui.resourceUri` (and the older flat `_meta["ui/resourceUri"]`); the host reads it with
// `resources/read` and runs it in a sandboxed iframe, then sends it the tool's result (`ui/notifications/tool-result`,
// whose structuredContent is the AskOut). Clients without MCP Apps read the same JSON as text.
//
// The page only shows the answer. It never calls a tool: the server cannot tell a person's click in the iframe from the
// model, so nothing here may approve or answer anything. Decisions stay in the Trina app, behind the "Open in Trina"
// link, which the host opens (`ui/open-link`); the iframe itself never navigates. No external script, font or request:
// the resource declares no CSP domains, so the host's restrictive default applies (connect-src 'none').

import fs from 'node:fs'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import { REPO_ROOT } from '../../../app-config'

export const UI_EXTENSION = 'io.modelcontextprotocol/ui'
export const UI_MIME = 'text/html;profile=mcp-app'
export const ASK_UI_URI = 'ui://trina/ask-answer'
/** the protocol version of the iframe ↔ host messages (ext-apps LATEST_PROTOCOL_VERSION) */
export const UI_PROTOCOL = '2026-01-26'

/** The `_meta` a tool carries to link this page. */
export const askUiMeta = { ui: { resourceUri: ASK_UI_URI }, 'ui/resourceUri': ASK_UI_URI }

const resourceMeta = { ui: { prefersBorder: true } }

/** The entry of `resources/list`. */
export const askUiResource = {
  uri: ASK_UI_URI,
  name: 'ask_answer',
  title: 'Answer of the team\'s AI',
  description: 'Shows the answer of ask / ask_result, with a link to the chat in the Trina app.',
  mimeType: UI_MIME,
  _meta: resourceMeta,
}

/**
 * The page's view of one AskOut, as an HTML string. Self-contained (no outside names): the page embeds this very
 * function's source, so the tests run the same code the iframe runs. Everything from the result is escaped first; the
 * answer's markdown is then a small subset (paragraphs, line breaks, bold, inline code, lists, http(s) links). Links
 * and the button carry their address in data-url and are opened by the host, never by the iframe.
 */
export function renderAsk(input: unknown): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  const safeUrl = (u: unknown) => typeof u === 'string' && u.length <= 2048 && /^https?:\/\/[^\s<>"'`\\]+$/i.test(u) ? u : null
  const inline = (raw: string) => raw.split('`').map((part, i, all) => {
    // odd parts are inline code (an unclosed backtick stays text)
    if (i % 2 === 1 && i < all.length - 1) return '<code>' + esc(part) + '</code>'
    const text = i % 2 === 1 ? '`' + part : part
    return esc(text)
      .replace(/\[([^\]\n]{1,500})\]\((https?:\/\/[^\s()]{1,2048})\)/gi, (_m, label: string, url: string) => '<a href="#" data-url="' + url + '">' + label + '</a>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
  }).join('')
  const md = (src: string) => {
    const out: string[] = []
    for (const block of src.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
      const lines = block.split('\n').filter(l => l.trim() !== '')
      if (!lines.length) continue
      const bullet = /^\s*[-*•]\s+/, num = /^\s*\d{1,4}[.)]\s+/
      if (lines.every(l => bullet.test(l))) { out.push('<ul>' + lines.map(l => '<li>' + inline(l.replace(bullet, '')) + '</li>').join('') + '</ul>'); continue }
      if (lines.every(l => num.test(l))) { out.push('<ol>' + lines.map(l => '<li>' + inline(l.replace(num, '')) + '</li>').join('') + '</ol>'); continue }
      out.push('<p>' + lines.map(l => inline(l.replace(/^#{1,6}\s+/, ''))).join('<br>') + '</p>')
    }
    return out.join('')
  }
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const status = typeof o.status === 'string' ? o.status : ''
  const text = (k: string) => typeof o[k] === 'string' ? o[k] as string : ''
  const heads: Record<string, [string, string]> = {
    done: ['ok', 'Answer from the team\'s AI'],
    running: ['wait', 'The team\'s AI is still working'],
    needs_you: ['you', 'Your decision is needed in the Trina app'],
    waiting_approval: ['wait', 'Waiting for an admin'],
    refused: ['bad', 'Not allowed'],
    failed: ['bad', 'No answer'],
  }
  const [tone, title] = heads[status] ?? ['wait', 'Asking the team\'s AI…']
  const notes: Record<string, string> = {
    running: 'The answer is not ready yet. The AI app gets it by calling ask_result with this ask_id.',
    needs_you: 'The team\'s AI is waiting for your answer or OK. You decide in the Trina app, not here: open the chat, decide there, then ask for the result again.',
    waiting_approval: 'An admin of your team decides on this question first, in the Trina app. Ask for the result again later.',
  }
  const parts = ['<div class="head ' + tone + '"><span class="dot"></span><span>' + esc(title) + '</span></div>']
  if (status === 'done' && text('answer')) parts.push('<div class="answer">' + md(text('answer')) + '</div>')
  if (notes[status]) parts.push('<p class="note">' + esc(notes[status]!) + '</p>')
  if (text('reason') && status !== 'done') parts.push('<p class="reason">' + esc(text('reason')) + '</p>')
  const url = safeUrl(o.url)
  if (url) parts.push('<div class="actions"><button type="button" data-url="' + esc(url) + '">Open in Trina</button></div>')
  if (text('ask_id')) parts.push('<p class="meta">ask_id ' + esc(text('ask_id')) + '</p>')
  return parts.join('')
}

const STYLE = `
:root{color-scheme:light dark;--bg:var(--color-background-primary,#fff);--fg:var(--color-text-primary,#1f2328);--muted:var(--color-text-secondary,#656d76);
--line:var(--color-border-primary,#d0d7de);--code:var(--color-background-secondary,#f3f4f6);--accent:var(--color-text-info,#0969da);
--ok:var(--color-text-success,#1a7f37);--bad:var(--color-text-danger,#cf222e);--warn:var(--color-text-warning,#9a6700);
--font:var(--font-sans,system-ui,-apple-system,"Segoe UI",sans-serif);--mono:var(--font-mono,ui-monospace,SFMono-Regular,Menlo,monospace)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:var(--color-background-primary,#0d1117);--fg:var(--color-text-primary,#e6edf3);
--muted:var(--color-text-secondary,#9198a1);--line:var(--color-border-primary,#30363d);--code:var(--color-background-secondary,#161b22);
--accent:var(--color-text-info,#4493f8);--ok:var(--color-text-success,#3fb950);--bad:var(--color-text-danger,#f85149);--warn:var(--color-text-warning,#d29922)}}
:root[data-theme=dark]{--bg:var(--color-background-primary,#0d1117);--fg:var(--color-text-primary,#e6edf3);--muted:var(--color-text-secondary,#9198a1);
--line:var(--color-border-primary,#30363d);--code:var(--color-background-secondary,#161b22);--accent:var(--color-text-info,#4493f8);
--ok:var(--color-text-success,#3fb950);--bad:var(--color-text-danger,#f85149);--warn:var(--color-text-warning,#d29922)}
html,body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 var(--font)}
#root{padding:14px 16px}
.head{display:flex;align-items:center;gap:8px;font-weight:600;margin-bottom:8px}
.dot{width:8px;height:8px;border-radius:50%;background:var(--warn);flex:none}
.ok .dot{background:var(--ok)}.bad .dot{background:var(--bad)}.you .dot{background:var(--accent)}
.answer p{margin:0 0 8px}.answer ul,.answer ol{margin:0 0 8px;padding-left:22px}
code{font-family:var(--mono);font-size:12.5px;background:var(--code);padding:1px 4px;border-radius:4px}
a{color:var(--accent);cursor:pointer}
.note,.reason{margin:0 0 8px;color:var(--muted)}.you~.note{color:var(--fg)}
.actions{margin:10px 0 4px}
button{font:inherit;font-weight:600;color:var(--bg);background:var(--fg);border:0;border-radius:6px;padding:6px 12px;cursor:pointer}
.meta{margin:6px 0 0;font-size:11.5px;color:var(--muted)}
`

const SCRIPT = `
(function(){
  var render = (${renderAsk.toString()});
  var root = document.getElementById('root'), next = 1, pending = {};
  function post(m){ window.parent.postMessage(m, '*') }
  function request(method, params){ var id = next++; post({jsonrpc:'2.0', id:id, method:method, params:params}); return new Promise(function(res){ pending[id] = res }) }
  function notify(method, params){ post({jsonrpc:'2.0', method:method, params:params}) }
  function theme(ctx){
    if (!ctx) return;
    if (ctx.theme === 'light' || ctx.theme === 'dark') document.documentElement.setAttribute('data-theme', ctx.theme);
    var vars = ctx.styles && ctx.styles.variables;
    if (vars && typeof vars === 'object') for (var k in vars) if (/^--[a-z0-9-]{1,60}$/.test(k) && typeof vars[k] === 'string' && !/[;{}<>]|url\\(/i.test(vars[k])) document.documentElement.style.setProperty(k, vars[k]);
  }
  function show(result){
    var out = result && result.structuredContent;
    if (!out && result && Array.isArray(result.content)) for (var i = 0; i < result.content.length; i++) { var c = result.content[i]; if (c && c.type === 'text') { try { out = JSON.parse(c.text) } catch (e) {} break } }
    root.innerHTML = render(out || {status:'failed', reason:'The answer could not be read.'});
    size();
  }
  function size(){ notify('ui/notifications/size-changed', {width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight}) }
  window.addEventListener('message', function(e){
    if (e.source !== window.parent) return;
    var m = e.data; if (!m || m.jsonrpc !== '2.0') return;
    if (m.id !== undefined && !m.method) { var p = pending[m.id]; delete pending[m.id]; if (p) p(m); return }
    if (m.method === 'ui/notifications/tool-result') show(m.params);
    else if (m.method === 'ui/notifications/host-context-changed') theme(m.params);
    else if (m.id !== undefined) post({jsonrpc:'2.0', id:m.id, result:{}});
  });
  document.addEventListener('click', function(e){
    var t = e.target && e.target.closest ? e.target.closest('[data-url]') : null;
    if (!t) return;
    e.preventDefault();
    var url = t.getAttribute('data-url');
    if (/^https?:\\/\\//i.test(url || '')) request('ui/open-link', {url: url});
  });
  if (window.ResizeObserver) new ResizeObserver(size).observe(document.documentElement);
  root.innerHTML = render({});
  request('ui/initialize', {protocolVersion:'${UI_PROTOCOL}', appInfo:{name:'trina-ask-answer', version:'1.0.0'}, appCapabilities:{availableDisplayModes:['inline']}}).then(function(m){
    if (m && m.result) theme(m.result.hostContext);
    notify('ui/notifications/initialized', {});
    size();
  });
})();
`

export const ASK_UI_HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Answer of the team's AI</title><style>${STYLE}</style></head>
<body><div id="root" role="status" aria-live="polite"></div><script>${SCRIPT}</script></body></html>
`

/** The card the web build makes with the MCP Apps SDK (web/mcp-apps/ask-answer, web/scripts/build-mcp-apps.ts): one
 * self-contained file in web/dist/mcp-apps/. Read once per file version; without it (a dev server or a test without a
 * web build) the page above. */
export const builtAskUiPath = (): string =>
  path.join(process.env[PRODUCT.envPrefix + 'WEB_DIST'] ?? path.join(REPO_ROOT, 'web', 'dist'), 'mcp-apps', 'ask-answer.html')
let built: { key: string; html: string } | null = null
export function askUiHtml(file = builtAskUiPath()): string {
  try {
    const st = fs.statSync(file)
    if (!st.isFile() || st.size > 8 * 1024 * 1024) return ASK_UI_HTML
    const key = `${file}:${st.size}:${st.mtimeMs}`
    if (built?.key !== key) built = { key, html: fs.readFileSync(file, 'utf8') }
    return built.html
  } catch { return ASK_UI_HTML }
}

/** The one content of `resources/read` for ASK_UI_URI. */
export const askUiContent = () => ({ uri: ASK_UI_URI, mimeType: UI_MIME, text: askUiHtml(), _meta: resourceMeta })
