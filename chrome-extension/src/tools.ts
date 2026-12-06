// The browser tools in the person's Chrome: a port of the desktop pane's tools (desktop/src/main/pane/pane.ts exec,
// computer, screenshot, upload, resize) onto chrome.debugger. Same inputs (shared/src/browser-tools.ts), same page
// script (desktop/src/main/pane/page-script.js, here in an isolated world the page cannot see or change). Password and
// payment-card fields are typed into like any other (the AI enters what the person gave it, like Claude:
// docs/decisions/20261130-browser-like-claude.md); a result names such a field's kind and length, never its value. What differs: tabs are the AI's tab group (tabs.ts), sites are checked
// against what the person allowed for the call (sites.ts) and a site nobody allowed comes back as needSite.
import { BROWSER_TOOLS, parseBrowserToolInput, type BrowserToolInput, type ParsedBrowserCall } from '../../shared/src/browser-tools'
import { MOD_BITS, parseKeyCombo, redactUrl, ToolError } from '../../desktop/src/common/input'
import type { PaneContent, PaneResult } from '../../desktop/src/common/browser-result'
import { cleanUploadName, uploadOrder, type UploadHow } from './upload-names'
import { cdp } from './cdp'
import { clickAt, movePointer, typeText, wheel, type Point } from './input-events'
import { aiTabId, sha256Hex } from './ids'
import { applyFetchAll, markScripted } from './guard'
import { findLeak, loadTaint, noteBlock, recordSecrets, siteLeak, siteOfUrl } from './taint'
import { checkUrl, normalizeUrl, originOf, type SiteRules } from './sites'
import { maskTokens, SCRIPT_REFUSED, scriptRefused } from './local-rules'
import { live } from './state'
import { createRunTab, isPersonTab, resolveRunTab, runTabs, useTab, type Run } from './runs'
import { forgetTab, pageOutline, rememberRead } from './outline'
import { ACCOUNT_EXPR, accountHold, accountLine, ACTION_AT_EXPR, ENTER_SENDS_EXPR, FIELD_EXPR, isEnterKey, noteWritten, overwriteHold, sawAccount, type FieldNow } from './keep-work'
import { attach, hold, intercept, netBusy, release, replayConsole, tabInfo, tabState, tabUrls, waitLoaded, waitReady, type TabState } from './tabs'

declare const __PAGE_SCRIPT__: string

/** The person has not allowed this site for the AI yet: nothing was done, the server asks and sends the call again. */
export class SiteNeeded extends ToolError {
  constructor(readonly host: string, readonly office?: true) {
    super(`The user has not allowed ${office ? 'the office-network address ' : ''}${host} for the AI yet; nothing was done there.`)
  }
}

export interface ToolOut extends PaneResult {
  needSite?: { host: string; office?: true }
}

export interface CallCtx {
  callId: string
  turnId: string
  /** the chat or scheduled run this call belongs to: its own window and tabs (runs.ts) */
  run: Run
  rules: SiteRules
  abort: AbortController
  cancelled: boolean
  notes: string[]
  /** the tabs this call touched (the popup counts them) */
  tabs: Set<number>
  /** a call of the person's own AI app on this computer (standalone, native port), not of a team */
  local?: boolean
}

/** at most this many bytes of files in one file_upload in Chrome (they cross into the page as base64) */
export const CHROME_UPLOAD_MAX_BYTES = 25 * 1024 * 1024
const MAX_KEY_PRESSES = 1000
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
const PRESETS: Record<string, { width: number; height: number; mobile: boolean } | null> = {
  mobile: { width: 375, height: 812, mobile: true },
  tablet: { width: 768, height: 1024, mobile: false },
  desktop: null,
}
const WORLD_NAME = 'ai-browser'
const CHOOSER_WAIT_MS = 3000
const OTHER_FRAME = 'Nothing was attached: that spot is inside a frame of another site embedded in the page (or a plug-in). Files are only attached to the page itself; ask the user to attach them there.'

/** password / payment-card fields (same rules as isPw in page-script.js and the desktop's PW_CHECK): a result about one
 * says its kind and length, never the value */
const PW_CHECK = `(() => {
  const isPw = (el) => {
    if (!el || el.tagName !== 'INPUT') return '';
    const ac = el.getAttribute('autocomplete') || '';
    if ((el.getAttribute('type') || '').toLowerCase() === 'password' || /(^|\\s)(current-|new-)?password(\\s|$)/i.test(ac)) return 'password';
    if (/(^|\\s)cc-(number|csc|exp|exp-month|exp-year)(\\s|$)/i.test(ac)) return 'payment';
    const id = (el.getAttribute('name') || '') + ' ' + (el.id || '');
    if (/card|cvc|cvv|\\bcsc\\b|cc-?num|cc-?exp|security-?_?code/i.test(id)) return 'payment';
    return '';
  };
  const deep = (el) => { while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; return el; };
  return {
    focused: () => { const el = deep(document.activeElement); return { pw: isPw(el), inFrame: !!el && (el.tagName === 'IFRAME' || el.tagName === 'FRAME') }; },
  };
})()`
/** What a point lands on, followed into same-origin frames (the desktop's POINT_OWNER): ok, frame, embed, none, moved. */
const POINT_OWNER = `((x, y, mark) => {
  const top = location.origin;
  if (top === 'null') return 'frame';
  let doc = document, el = null;
  for (let depth = 0; ; depth++) {
    if (depth > 8) return 'frame';
    el = doc.elementFromPoint(x, y);
    while (el && el.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    if (!el) return 'none';
    const t = el.tagName;
    if (t === 'EMBED' || t === 'OBJECT') return 'embed';
    if (t !== 'IFRAME' && t !== 'FRAME') break;
    let inner = null;
    try { inner = el.contentDocument; if (!inner || inner.location.origin !== top) return 'frame'; } catch (e) { return 'frame'; }
    const r = el.getBoundingClientRect(), cs = el.ownerDocument.defaultView.getComputedStyle(el);
    x -= r.left + parseFloat(cs.borderLeftWidth || '0') + parseFloat(cs.paddingLeft || '0');
    y -= r.top + parseFloat(cs.borderTopWidth || '0') + parseFloat(cs.paddingTop || '0');
    doc = inner;
  }
  if (mark === 'set') window.__uploadPoint = el;
  if (mark === 'same' && window.__uploadPoint !== el) return 'moved';
  return 'ok';
})`
/** Builds File objects from base64 in the page (isolated world) and puts them into a file field. */
const PUT_FILES = `function (files) {
  const d = this.ownerDocument;
  if (!(this.tagName === 'INPUT' && String(this.type).toLowerCase() === 'file')) return { error: 'notfile' };
  if (this.disabled) return { error: 'disabled' };
  if (!this.multiple && files.length > 1) return { error: 'one' };
  if (!d || !d.defaultView || d.defaultView.location.origin !== location.origin) return { error: 'frame' };
  const dt = new DataTransfer();
  for (const f of files) {
    const bin = atob(f.b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    dt.items.add(new File([bytes], f.name, { type: f.type }));
  }
  this.files = dt.files;
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return { n: this.files ? this.files.length : -1 };
}`
/** A drop of the files on the element the point check kept (window.__uploadPoint, isolated world). */
const DROP_FILES = `function (files, x, y) {
  const el = window.__uploadPoint;
  if (!el || !el.isConnected) return 'gone';
  const dt = new DataTransfer();
  for (const f of files) {
    const bin = atob(f.b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    dt.items.add(new File([bytes], f.name, { type: f.type }));
  }
  for (const type of ['dragenter', 'dragover', 'drop']) {
    el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt }));
  }
  return 'ok';
}`

const PAGE_SETUP = `window.__name = window.__name || ((f) => f);\n${typeof __PAGE_SCRIPT__ === 'string' ? __PAGE_SCRIPT__ : ''}\n;window.__aiCheck = ${PW_CHECK}; true`

type SecretField = 'password' | 'payment'
const asSecret = (v: unknown): SecretField | '' => (v === 'payment' ? 'payment' : v ? 'password' : '')
/** what a result says it put into a secret field: its kind and length only */
const secretTyped = (kind: SecretField, n: number) => `${n} character${n === 1 ? '' : 's'} into a ${kind === 'payment' ? 'payment card' : 'password'} field (not shown)`
const ok = (text: string, images: PaneContent[] = []): ToolOut => ({ content: [{ type: 'text', text }, ...images], isError: false })
const err = (text: string): ToolOut => ({ content: [{ type: 'text', text }], isError: true })
export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

/** Tools whose result carries what the page shows (text, tree, pixels, script values). */
function returnsPageData(call: ParsedBrowserCall): boolean {
  if (BROWSER_TOOLS[call.tool].kind === 'reads-tab' || call.tool === 'javascript_tool') return true
  return call.tool === 'computer' && (call.input.action === 'screenshot' || call.input.action === 'zoom')
}

/** May the AI use this page address in this call? Throws the hand-over sentence or SiteNeeded. */
function permit(url: string, rules: SiteRules, tool: string): void {
  const v = checkUrl(url, rules, live.link?.teamHosts ?? [])
  if (v.kind === 'blank') {
    if (tool === 'javascript_tool') throw new ToolError('javascript_tool needs a web page: open one with navigate first (the user will be asked about that site).')
    return
  }
  if (v.kind === 'blocked') throw new ToolError(v.message)
  if (v.kind === 'need') throw new SiteNeeded(v.host, 'office' in v ? v.office : undefined)
}

// ------------------------------------------------------------------ batch and single

export async function runTool(ctx: CallCtx, call: ParsedBrowserCall): Promise<ToolOut> {
  // the secrets an earlier worker of this browser session recorded (taint.ts)
  await loadTaint()
  return call.tool === 'browser_batch' ? batch(ctx, call.input) : single(ctx, call)
}

// ------------------------------------------------------------------ secrets (taint.ts)

/** A tool input that would take a secret the AI was shown on one site to another: refused before anything is done,
 * with the sentence the AI hears (no question: "Allow all sites" too; the popup shows it afterwards). */
function secretGate(ctx: CallCtx, destUrl: string, payloads: readonly string[], how: string): void {
  // every run's secrets (a run id that changed, a second session of the same agent)
  const leak = findLeak(undefined, destUrl, payloads)
  if (leak) throw new ToolError(noteBlock(ctx.run.id, leak, how))
}

/** the page the AI last copied from (a copy key, or a script that may write the clipboard): a paste carries it */
let lastCopy: { site: string; at: number } | null = null
const COPY_KEY = /^(cmd|ctrl|meta|control)\+(c|x)$/i
const PASTE_KEY = /^((cmd|ctrl|meta|control)\+v|shift\+insert)$/i

/** A paste key on a page of another site than the one copied from, while that site's secrets are on record. */
function pasteGate(ctx: CallCtx, call: ParsedBrowserCall, pageUrl: string): void {
  if (call.tool !== 'computer' || call.input.action !== 'key' || !lastCopy) return
  if (!(call.input.text ?? '').trim().split(/\s+/).some((k) => PASTE_KEY.test(k))) return
  const leak = siteLeak(lastCopy.site, pageUrl)
  if (leak) throw new ToolError(noteBlock(ctx.run.id, leak, 'paste'))
}

/** after a call: what it copied, and what it typed into this document */
function noteSent(call: ParsedBrowserCall, st: TabState, pageUrl: string): void {
  if (call.tool === 'computer' && call.input.action === 'key' && (call.input.text ?? '').trim().split(/\s+/).some((k) => COPY_KEY.test(k))) lastCopy = { site: siteOfUrl(pageUrl), at: Date.now() }
  if (call.tool === 'javascript_tool' && /clipboard|execCommand/i.test(call.input.text)) lastCopy = { site: siteOfUrl(pageUrl), at: Date.now() }
  const sent = carried(call)
  if (sent && call.tool !== 'javascript_tool') st.typed = `${st.typed}${sent.payloads.join('')}`.slice(-8192)
}

/** Record the secrets the page holds without the AI being given them as text (a screenshot, the page a script runs
 * in): its outline with field values and hidden parts, and its text. */
async function rememberPage(ctx: CallCtx, st: TabState, url: string): Promise<void> {
  const tree = await page(st, `tree(${JSON.stringify({ filter: 'all', depth: 30, maxChars: PAGE_READ_CHARS, hidden: true })})`).catch(() => null)
  const text = await page(st, 'text()').catch(() => '')
  await remember(ctx, [url], `${typeof tree?.text === 'string' ? tree.text : ''}\n${typeof text === 'string' ? text : ''}`)
}

/** What an input of this tool sends into the page, and how a block names it (null: nothing it carries). */
function carried(call: ParsedBrowserCall): { payloads: string[]; how: string } | null {
  if (call.tool === 'javascript_tool') return { payloads: [call.input.text], how: 'script' }
  if (call.tool === 'form_input') return { payloads: [String(call.input.value)], how: 'form value' }
  if (call.tool === 'computer' && call.input.action === 'type' && typeof call.input.text === 'string') return { payloads: [call.input.text], how: 'typing' }
  // single keys pressed one by one type text too ("a b c", "space")
  if (call.tool === 'computer' && call.input.action === 'key' && call.input.text) {
    const chars = call.input.text.trim().split(/\s+/).map((k) => (k.length === 1 ? k : /^space$/i.test(k) ? ' ' : '')).join('')
    if (chars) return { payloads: [chars.repeat(Math.min(call.input.repeat ?? 1, 50))], how: 'typing' }
  }
  return null
}

/** Record the secrets in what the AI is given, as shown on these pages; a run's first secret puts the request check on
 * the tabs this call uses (guard.ts). */
async function remember(ctx: CallCtx, urls: readonly string[], out: ToolOut | string): Promise<void> {
  const text = typeof out === 'string' ? out : out.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
  if (!recordSecrets(ctx.run.id, urls, text)) return
  for (const id of ctx.tabs) {
    const s = tabState(id)
    if (s?.attached) await applyFetchAll(s)
  }
}

async function batch(ctx: CallCtx, input: BrowserToolInput['browser_batch']): Promise<ToolOut> {
  const { actions } = input
  if (actions.some((a) => a.name === 'browser_batch')) return err('browser_batch cannot be nested; list the sub-actions directly.')
  if (actions.some((a) => a.name === 'preview_start')) return err('preview_start is not batchable; call it on its own (or start the batch with navigate).')
  if (actions.some((a) => a.name === 'file_upload')) return err('file_upload is not batchable; call it on its own.')
  const content: PaneContent[] = []
  for (let i = 0; i < actions.length; i++) {
    if (ctx.cancelled) return { content: [...content, { type: 'text', text: 'Stopped.' }], isError: true }
    const a = actions[i]
    const sub = { ...a.input }
    if (input.save_to_disk && a.name === 'computer') sub.save_to_disk = true
    const p = parseBrowserToolInput(a.name, sub)
    // the page's outline once, after the last action (the earlier ones' pages are gone by then)
    const r = p.ok ? await single(ctx, p.call, i === actions.length - 1) : err(p.error)
    content.push({ type: 'text', text: `[${i + 1}/${actions.length}] ${a.name}${r.isError ? ' failed' : ''}:` }, ...r.content)
    if (r.isError) {
      content.push({ type: 'text', text: `Stopped at action ${i + 1}; the remaining ${actions.length - i - 1} were not run.` })
      return { content, isError: true, ...(r.needSite ? { needSite: r.needSite } : {}) }
    }
  }
  return { content, isError: false }
}

/** `withPage`: a call that changes or opens a page ends with the page's outline (pageAfter) */
async function single(ctx: CallCtx, call: ParsedBrowserCall, withPage = true): Promise<ToolOut> {
  let st: TabState | undefined
  try {
    switch (call.tool) {
      case 'tabs_context': {
        const list = await runTabs(ctx.run)
        const urls = await tabUrls(list.map((t) => t.id!))
        const tabs = list.map((t) => ({ tabId: aiTabId(t.id!), origin: originOf(urls.get(t.id!) ?? ''), isActive: t.active, ...(isPersonTab(ctx.run, t.id!) ? { userIsOnIt: true } : {}) }))
        return ok(`${JSON.stringify({ browserOpen: tabs.length > 0, tabs }, null, 2)}\n${ctx.run.personal ? 'These are this task\'s tabs in the user\'s own Chrome window (they asked from its side panel; userIsOnIt: the tab they were on); the AI sees no other tab.' : 'These are the tabs of this task\'s own window in the user\'s Chrome; the AI sees no other tab.'}`)
      }
      case 'tabs_create': {
        const id = await createRunTab(ctx.run, ctx.turnId, Boolean(call.input.foreground), ctx.abort.signal)
        return ok(`Created tab ${aiTabId(id)}${call.input.foreground ? ' (fronted)' : ' in the background'}. Load a page into it with navigate and this tabId.`)
      }
      case 'tabs_select': {
        const id = (await resolveRunTab(ctx.run, ctx.turnId, call.input.tabId, true))!
        // the active tab of this task's own window only: no window is raised or focused
        await chrome.tabs.update(id, { active: true })
        return ok(`Fronted tab ${aiTabId(id)}.`)
      }
      case 'tabs_close': {
        const id = (await resolveRunTab(ctx.run, ctx.turnId, call.input.tabId, true))!
        // the tab the person was on when they asked from the side panel stays theirs
        if (isPersonTab(ctx.run, id)) return err('Not closed: this is the tab the user is on (they asked from the side panel). Close only tabs this task opened.')
        await chrome.tabs.remove(id)
        forgetTab(outlineKey(ctx), id)
        return ok(`Closed tab ${aiTabId(id)}.`)
      }
      case 'preview_start': {
        const url = normalizeUrl(call.input.url)
        // first: an address that carries a secret is refused before the person could be asked about its site
        secretGate(ctx, url, [url], 'page address')
        permit(url, ctx.rules, call.tool)
        const id = await createRunTab(ctx.run, ctx.turnId, true, ctx.abort.signal)
        st = await use(ctx, id)
        await load(ctx, st, url)
        const info = await tabInfo(id)
        const out = ok(`Opened ${info.url} in the user's Chrome — tabId ${aiTabId(id)}. Title: ${info.title}${await accountNote(ctx, st, info.url)}${withPage ? await pageAfter(ctx, st, info.url) : ''}`)
        await remember(ctx, [info.url], out)
        return out
      }
      case 'navigate': {
        const raw = call.input.url
        if (raw === 'back' || raw === 'forward') {
          const id = (await resolveRunTab(ctx.run, ctx.turnId, call.input.tabId, true))!
          await front(id)
          st = await use(ctx, id)
          return await history(ctx, st, raw, withPage)
        }
        const url = normalizeUrl(raw)
        // first: an address that carries a secret is refused before the person could be asked about its site
        secretGate(ctx, url, [url], 'page address')
        permit(url, ctx.rules, call.tool)
        const id = (await resolveRunTab(ctx.run, ctx.turnId, call.input.tabId, false)) ?? (await createRunTab(ctx.run, ctx.turnId, true, ctx.abort.signal))
        await front(id)
        st = await use(ctx, id)
        st.forceLeave = Boolean(call.input.force)
        try {
          await load(ctx, st, url)
        } finally {
          st.forceLeave = false
        }
        const check = await passCheck(st, ctx.abort.signal)
        const info = await tabInfo(id)
        const out = ok(`Navigated tab ${aiTabId(id)} to ${info.url} — ${info.title}${check}${await accountNote(ctx, st, info.url)}${withPage ? await pageAfter(ctx, st, info.url) : ''}`)
        await remember(ctx, [info.url], out)
        return out
      }
      case 'browser_batch':
        return err('browser_batch cannot be nested.')
    }
    // every other tool acts on a group tab whose page the person allowed
    const id = (await resolveRunTab(ctx.run, ctx.turnId, (call.input as { tabId?: string }).tabId, true))!
    // the tab the person was on when they asked from the side panel: no script of the AI's there (letting go of a
    // scripted page sends it to about:blank, which would take their page away; docs/decisions/20261129-chrome-side-panel.md)
    if (call.tool === 'javascript_tool' && isPersonTab(ctx.run, id)) return err("Not run: scripts are not run in the tab the user is on. Use read_page, get_page_text, find, computer or form_input there, or open the page in a new tab of this task (navigate without tabId after tabs_create) and run the script there.")
    const beforeInfo = await tabInfo(id)
    const before = beforeInfo.url
    // what this input would send into the page: a secret shown on another site is refused (taint.ts)
    const sends = carried(call)
    // with what was typed into this document before: a secret typed in pieces adds up
    if (sends) secretGate(ctx, before, call.tool === 'javascript_tool' ? sends.payloads : [...sends.payloads, `${tabState(id)?.typed ?? ''}${sends.payloads.join('')}`], sends.how)
    pasteGate(ctx, call, before)
    permit(before, ctx.rules, call.tool)
    // Chrome slows background tabs down to seconds per command: the tab the AI acts on is the active tab of its own
    // task window (never the person's window, and the window is not raised)
    await front(id)
    st = await use(ctx, id)
    const kind = BROWSER_TOOLS[call.tool].kind
    if (kind === 'mutates-tab') await intercept(st)
    const started = Date.now()
    const result = await exec(ctx, st, call, before)
    // what the page or a script gave back (not the echo of what the AI typed: a key the user gave it is not the page's)
    if (!sends || call.tool === 'javascript_tool') await remember(ctx, [before], result)
    if (!result.isError) noteSent(call, st, before)
    // a picture of the page: what it shows is recorded as text (a key read off a screenshot is a key all the same)
    if (call.tool === 'computer' && (call.input.action === 'screenshot' || call.input.action === 'zoom')) await rememberPage(ctx, st, before)
    // a page that moved to another site while it was read (or photographed): nothing of it goes to the AI
    if (returnsPageData(call)) {
      const now = (await tabInfo(id)).url
      if (now !== before) permit(now, ctx.rules, call.tool)
    }
    if (changesPage(call)) {
      await settle(st, ctx.abort.signal, started)
      // a bot check the action led to (not one the page already was: the AI was told about that one)
      const check = isCheckTitle(beforeInfo.title) ? '' : await passCheck(st, ctx.abort.signal)
      // where the action took the page, so no screenshot is needed to find out (only a page the person allowed)
      const now = await tabInfo(id).catch(() => null)
      if (now && now.url !== before && allowed(now.url, ctx.rules)) result.content.push({ type: 'text', text: `The page is now ${redactUrl(now.url)} — ${now.title}${check}${await accountNote(ctx, st, now.url)}` })
      else if (check) result.content.push({ type: 'text', text: check.trim() })
      if (withPage && !result.isError && now && allowed(now.url, ctx.rules)) {
        const outline = await pageAfter(ctx, st, now.url)
        if (outline) result.content.push({ type: 'text', text: outline.trimStart() })
      }
    }
    const moved = takeBlocked(st)
    if (moved) result.content.push({ type: 'text', text: moved.office ? `The page tried to open the office-network address ${moved.host}, which the user has not allowed; it was not loaded. Open it with navigate if it is needed (the user will be asked).` : `The page tried to open ${moved.host}, which the user has not allowed for the AI; it was not loaded. Open it with navigate if it is needed (the user will be asked).` })
    return result
  } catch (e) {
    if (e instanceof SiteNeeded) return { content: [{ type: 'text', text: e.message }], isError: true, needSite: { host: e.host, ...(e.office ? { office: true as const } : {}) } }
    return err(e instanceof ToolError ? e.message : `Error: ${String((e as Error)?.message ?? e).split('\n')[0]}`)
  } finally {
    if (st) await release(st)
  }
}

/** Attach (lazily), hold the tab for this call, remember it as the AI's last tab. */
async function use(ctx: CallCtx, tabId: number): Promise<TabState> {
  // a call that was stopped (or ran out of time) attaches to nothing more: its answer is already sent
  if (ctx.cancelled) throw new ToolError(String((ctx.abort.signal.reason as Error)?.message ?? 'Stopped.'))
  const st = await attach(tabId, ctx.rules)
  // the guard checks this run's secrets in the tab's requests (guard.ts secretVerdict)
  st.runId = ctx.run.id
  st.secretBlock = undefined
  await hold(st)
  ctx.tabs.add(tabId)
  useTab(ctx.run, ctx.turnId, tabId)
  return st
}

async function load(ctx: CallCtx, st: TabState, url: string) {
  st.blockedNav = undefined
  const loaded = waitLoaded(st, NAV_MS, ctx.abort.signal)
  const r = await cdp<{ loaderId?: string; errorText?: string }>(st.target, 'Page.navigate', { url })
  if (r.errorText && /ERR_BLOCKED_BY_CLIENT/.test(r.errorText)) {
    // the load (or a redirect) carried a secret to another site (guard.ts secretVerdict)
    if (st.secretBlock) throw new ToolError(st.secretBlock)
    const moved = takeBlocked(st)
    if (moved) throw new SiteNeeded(moved.host, moved.office)
    throw new ToolError(`Opening ${redactUrl(url)} was blocked: it led to an address the AI may not open in the user's Chrome (the team's own address or this computer).`)
  }
  if (r.errorText && !/ERR_ABORTED/.test(r.errorText)) throw new ToolError(`Could not load ${url}: ${r.errorText}`)
  if (r.loaderId && !r.errorText) {
    // the page is usable once its document is ready and it stopped changing; its last pictures and ads may still load
    const ready = waitReady(st, NAV_MS, ctx.abort.signal).then(() => quiet(st, QUIET_MS, NAV_QUIET_MAX_MS, ctx.abort.signal))
    await Promise.race([loaded, ready])
  }
  // a redirect to a site nobody allowed was stopped (guard.ts): the person is asked about that site
  const moved = takeBlocked(st)
  if (moved) throw new SiteNeeded(moved.host, moved.office)
}

/** The page load the guard stopped during this call (guard.ts onRequestPaused), taken once. */
function takeBlocked(st: TabState): TabState['blockedNav'] {
  const moved = st.blockedNav
  st.blockedNav = undefined
  return moved
}

async function history(ctx: CallCtx, st: TabState, dir: 'back' | 'forward', withPage: boolean): Promise<ToolOut> {
  const h = await cdp<{ currentIndex: number; entries: { id: number; url: string; title: string }[] }>(st.target, 'Page.getNavigationHistory')
  const entry = h.entries[h.currentIndex + (dir === 'back' ? -1 : 1)]
  if (!entry) return ok(`There is no page to go ${dir} to.`)
  permit(entry.url, ctx.rules, 'navigate')
  const loaded = waitLoaded(st, 10_000, ctx.abort.signal)
  const ready = waitReady(st, 10_000, ctx.abort.signal).then(() => quiet(st, QUIET_MS, NAV_QUIET_MAX_MS, ctx.abort.signal))
  await cdp(st.target, 'Page.navigateToHistoryEntry', { entryId: entry.id })
  await Promise.race([loaded, ready])
  const info = await tabInfo(st.tabId)
  return ok(`Went ${dir}: ${info.url} — ${info.title}${withPage ? await pageAfter(ctx, st, info.url) : ''}`)
}

/** how much of the page's outline an action's result carries (read_page gives the rest) */
export const PAGE_AFTER_CHARS = 16_000
/** how much of the page an action reads to compare it with the last outline (outline.ts): the whole page, mostly */
const PAGE_READ_CHARS = 400_000

/**
 * What the page shows after a call that opened or changed it, so the AI checks the result without another call: the
 * outline read_page gives (hidden parts left out), up to PAGE_AFTER_CHARS, or on the same document as the last
 * outline this session got for the tab only what changed (outline.ts). Playwright MCP's actions end with the page
 * snapshot the same way (github.com/microsoft/playwright-mcp, Apache-2.0: the idea, not its code). '' for a page
 * the person did not allow, a blank tab or a page that cannot be read now (the call itself still worked).
 */
async function pageAfter(ctx: CallCtx, st: TabState, url: string): Promise<string> {
  if (ctx.cancelled || !st.attached || !allowed(url, ctx.rules)) return ''
  try {
    const r = await page(st, `tree(${JSON.stringify({ filter: 'all', depth: 30, maxChars: PAGE_READ_CHARS })})`)
    // the page went on to another address while it was read: nothing of it (that one may not be allowed)
    if (!r?.text || (await tabInfo(st.tabId)).url !== url) return ''
    const outline = pageOutline(outlineKey(ctx), st.tabId, r, PAGE_AFTER_CHARS)
    await remember(ctx, [url], outline)
    return outline
  } catch {
    return ''
  }
}

// ------------------------------------------------------------------ the person's work and account (keep-work.ts)

/** The first write into a field that holds text this task did not write (a draft the site restored): not done, the AI
 * is told once (a tool error, no question for the person); the same call again goes on. A field the write goes on to
 * counts as this task's from then on. */
async function heldOverwrite(ctx: CallCtx, st: TabState, ref: string | null, how: 'set' | 'type', pageUrl: string): Promise<ToolOut | null> {
  const f = (await inWorld(st, `${FIELD_EXPR}(${JSON.stringify(ref)})`).catch(() => null))?.value as FieldNow | null | undefined
  if (!f?.ref) return null
  const key = `${ctx.run.id}|${f.ref}`
  const text = st.wrote.has(f.ref) || st.held.has(key) ? null : overwriteHold(f, how)
  if (!text) {
    st.wrote.add(f.ref)
    return null
  }
  st.held.add(key)
  // the start of the page's text is what the AI is shown here: its secrets are recorded as the page's (taint.ts)
  await remember(ctx, [pageUrl], text)
  return err(text)
}

/** The account the page is signed in as ('' when its top bar shows none). */
async function signedInAs(st: TabState): Promise<string> {
  const v = (await inWorld(st, ACCOUNT_EXPR).catch(() => null))?.value
  return typeof v === 'string' ? v : ''
}

/** A result's line naming the page's signed-in account (and the run notes it), '' when none shows or the page is not
 * allowed. */
async function accountNote(ctx: CallCtx, st: TabState, url: string): Promise<string> {
  if (ctx.cancelled || !st.attached || !allowed(url, ctx.rules)) return ''
  const email = await signedInAs(st)
  sawAccount(ctx.run.id, email)
  return email ? `\n${accountLine(email)}` : ''
}

/** The first click on a button (or Enter in a form field) on a page signed in as another account than one this task
 * saw on its earlier pages: not done, the AI is told both accounts once (a personal account is often right). */
async function heldAccount(ctx: CallCtx, st: TabState, at: { x: number; y: number } | 'enter'): Promise<ToolOut | null> {
  const acts = at === 'enter'
    ? (await inWorld(st, ENTER_SENDS_EXPR).catch(() => null))?.value === true
    : (await inWorld(st, `${ACTION_AT_EXPR}(${Number(at.x)}, ${Number(at.y)})`).catch(() => null))?.value === true
  if (!acts) return null
  const text = accountHold(ctx.run.id, await signedInAs(st))
  return text ? err(text) : null
}

/** whose outlines outline.ts compares: one chat turn or MCP session (its turn) of one run */
const outlineKey = (ctx: CallCtx) => `${ctx.run.id}|${ctx.turnId}`

/** A call that may change the page (a click, keys, a form value, a scroll): the tools that only read or photograph
 * the page, and wait (it waits itself), leave it as it is. */
function changesPage(call: ParsedBrowserCall): boolean {
  if (BROWSER_TOOLS[call.tool].kind !== 'mutates-tab' || call.tool === 'javascript_tool' || call.tool === 'resize_window') return false
  return call.tool !== 'computer' || !['screenshot', 'zoom', 'wait'].includes(call.input.action)
}

const allowed = (url: string, rules: SiteRules) => {
  if (checkUrl(url, rules, live.link?.teamHosts ?? []).kind === 'blank') return false
  try {
    permit(url, rules, 'navigate')
    return true
  } catch {
    return false
  }
}

/** Let what an action started finish: a page load it began (NAV_MS at most), then until the page stops changing
 * (QUIET_MS without a change, SETTLE_MAX_MS at most), so the AI needs no wait step after a click (the 2026-11-29
 * benchmark: wait steps were a third of the browser time). */
async function settle(st: TabState, signal?: AbortSignal, since = Date.now()) {
  const t0 = Date.now()
  await sleep(60, signal)
  // a new document the action started (not a page whose ads are still loading: its DOM is ready)
  if (st.attached && !st.domReady) await waitReady(st, NAV_MS, signal)
  // what the action asked the site for (search results, a filter's update): the requests that started from the action
  // until ACTION_START_MS after it are waited for, ACTION_NET_MS at most, as Playwright MCP waits for an action's
  // requests (up to 10 s there). Later ones (a page's polling, its ads) do not hold the action.
  if (st.attached) await sleep(Math.max(0, since + ACTION_START_MS - Date.now()), signal)
  const own = [...st.pending].filter(([, at]) => at >= since && at <= since + ACTION_START_MS + 60).map(([id]) => id)
  while (st.attached && own.some((id) => st.pending.has(id)) && Date.now() - t0 < ACTION_NET_MS && !signal?.aborted) await sleep(50, signal)
  if (st.attached) await quiet(st, QUIET_MS, SETTLE_MAX_MS, signal)
}

/** a page load an action or navigate waits for at most */
const NAV_MS = 15_000
/** the page counts as settled after this long without a change to its document */
const QUIET_MS = 250
/** an action waits at most this long for the page to stop changing (pages with tickers and ads never do) */
const SETTLE_MAX_MS = 1500
/** an action waits at most this long for the requests it started (search results that take a few seconds) */
const ACTION_NET_MS = 5000
/** requests that start this soon after an action are the action's (a click's handler fetching results) */
const ACTION_START_MS = 300
/** after its document is ready, a new page waits at most this long to stop changing (else for its load event) */
const NAV_QUIET_MAX_MS = 4000
/** wait ends early after this long without a change (a page still filling in keeps it waiting) */
const WAIT_QUIET_MS = 1000
/** how long a bot check page ("Just a moment...") is given to let the browser through by itself */
export const CHECK_WAIT_MS = 25_000

/** requests the page started this recently and still waits for keep it unsettled (older ones are streams, long polls) */
const NET_PENDING_MS = 3000

/** Wait until the page waits for no request (NET_PENDING_MS) and its document has not changed for `quietMs` (true),
 * or `maxMs` passed or the page went (false). A load that starts meanwhile is waited for. */
async function quiet(st: TabState, quietMs: number, maxMs: number, signal?: AbortSignal): Promise<boolean> {
  const until = Date.now() + maxMs
  for (let i = 0; i < 20 && !signal?.aborted && st.attached; i++) {
    // what the action asked the site for (search results, a filter's update) comes first
    while (netBusy(st, NET_PENDING_MS) && Date.now() < until && !signal?.aborted) await sleep(50, signal)
    const left = until - Date.now()
    if (left <= 0) return false
    const navs = st.navs
    // bounded here too: a page's timers can be slowed or its renderer stuck
    const r = await Promise.race([inWorld(st, `new Promise((res) => {
      let t = 0; const end = (v) => { o.disconnect(); clearTimeout(t); clearTimeout(cap); res(v) };
      const o = new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => end(true), ${quietMs}) });
      o.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
      t = setTimeout(() => end(true), ${quietMs}); const cap = setTimeout(() => end(false), ${Math.round(left)});
    })`).catch(() => null), sleep(left + 300, signal).then(() => null)])
    // the document went (a new one is loading or came): wait for it, then look again
    if (st.navs !== navs || !st.domReady) { await waitReady(st, Math.max(0, until - Date.now()), signal); continue }
    if (!r || typeof r.value !== 'boolean') return false
    if (!r.value) return false
    if (!netBusy(st, NET_PENDING_MS)) return true
  }
  return false
}

/** A bot check page of the site's protection service (Cloudflare's "Just a moment...", "Checking your browser"): its
 * title, and the check's own words on the page or its challenge scripts (a real page titled "Just a moment" is not one) */
const CHECK_TITLE = /^(just a moment|attention required|checking your browser|un instant|einen moment|un momento|請稍候|잠시만 기다리)/i
const CHECK_WORDS = /security verification|verify you are human|checking (if the site connection is secure|your browser)|enable javascript and cookies to continue/i
const isCheckTitle = (title: string) => CHECK_TITLE.test(title.trim())
async function isCheckPage(st: TabState, title: string): Promise<boolean> {
  if (!isCheckTitle(title)) return false
  for (const r of st.network.values()) if (/challenges\.cloudflare\.com|\/cdn-cgi\/challenge-platform\//.test(r.url)) return true
  const words = await Promise.race([inWorld(st, `(document.body ? document.body.innerText : '').slice(0, 3000)`).catch(() => null), sleep(1000).then(() => null)])
  return typeof words?.value === 'string' && CHECK_WORDS.test(words.value)
}

/** A bot check page lets a real browser through by itself after a few seconds: wait for that (CHECK_WAIT_MS at
 * most) instead of handing back the check page. What the AI is told about it, or ''. */
async function passCheck(st: TabState, signal?: AbortSignal): Promise<string> {
  const first = await tabInfo(st.tabId).catch(() => null)
  if (!first || !(await isCheckPage(st, first.title))) return ''
  const t0 = Date.now()
  while (Date.now() - t0 < CHECK_WAIT_MS && !signal?.aborted && st.attached) {
    await Promise.race([waitReady(st, 1000, signal), sleep(1000, signal)])
    const now = await tabInfo(st.tabId).catch(() => null)
    if (now && !isCheckTitle(now.title)) {
      await quiet(st, QUIET_MS, SETTLE_MAX_MS, signal)
      return `\n(The site showed a bot check first; it let the browser through after ${Math.round((Date.now() - t0) / 1000)}s.)`
    }
  }
  return `\nThe site still shows its bot check ("${first.title.slice(0, 60)}") after ${Math.round((Date.now() - t0) / 1000)}s. Do not click it; navigate once more, or tell the user the site blocks automated visits.`
}

// ------------------------------------------------------------------ the page script (isolated world)

async function world(st: TabState): Promise<number> {
  if (st.world !== undefined) return st.world
  const w = await cdp<{ executionContextId: number }>(st.target, 'Page.createIsolatedWorld', { frameId: st.mainFrameId, worldName: WORLD_NAME, grantUniveralAccess: false })
  const r = await cdp<any>(st.target, 'Runtime.evaluate', { expression: PAGE_SETUP, contextId: w.executionContextId, returnByValue: true })
  if (r.exceptionDetails) throw new ToolError(`The page could not be read (${r.exceptionDetails.text ?? 'script error'}).`)
  st.world = w.executionContextId
  return st.world
}

/** Evaluate in the isolated world; a world gone with its document is made again once. */
async function inWorld(st: TabState, expression: string, byValue = true): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const contextId = await world(st)
    try {
      const r = await cdp<any>(st.target, 'Runtime.evaluate', { expression, contextId, returnByValue: byValue, awaitPromise: true })
      if (r.exceptionDetails) throw new ToolError(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
      return r.result
    } catch (e) {
      if (attempt === 0 && /context/i.test(String((e as Error)?.message ?? e)) && !(e instanceof ToolError)) {
        st.world = undefined
        continue
      }
      throw e
    }
  }
}

/** Call a page-script helper (window.__claude.* in the isolated world) and return its value. */
async function page(st: TabState, call: string): Promise<any> {
  return (await inWorld(st, `window.__claude.${call}`)).value
}

/** The focused field is a password or payment-card field (its kind), or ''. Frames are asked too. */
async function passwordFocused(st: TabState): Promise<SecretField | ''> {
  const top = ((await inWorld(st, '__aiCheck.focused()').catch(() => null))?.value ?? { pw: '', inFrame: false }) as { pw: unknown; inFrame: boolean }
  if (asSecret(top.pw)) return asSecret(top.pw)
  if (!top.inFrame) return ''
  // focus is inside a frame (card fields usually are): frames of this process, then other sites' frames
  const tree = await cdp<{ frameTree: FrameNode }>(st.target, 'Page.getFrameTree').catch(() => null)
  const frames: string[] = []
  const walk = (n: FrameNode) => n.childFrames?.forEach((c) => (frames.push(c.frame.id), walk(c)))
  if (tree) walk(tree.frameTree)
  for (const frameId of frames) {
    const w = await cdp<{ executionContextId: number }>(st.target, 'Page.createIsolatedWorld', { frameId, worldName: WORLD_NAME }).catch(() => null)
    if (!w) continue
    const r = await cdp<any>(st.target, 'Runtime.evaluate', { expression: `${PW_CHECK}.focused()`, contextId: w.executionContextId, returnByValue: true }).catch(() => null)
    if (asSecret(r?.result?.value?.pw)) return asSecret(r.result.value.pw)
  }
  for (const [sessionId, type] of st.children) {
    if (type !== 'iframe') continue
    const r = await cdp<any>({ tabId: st.tabId, sessionId }, 'Runtime.evaluate', { expression: `${PW_CHECK}.focused()`, returnByValue: true }).catch(() => null)
    if (asSecret(r?.result?.value?.pw)) return asSecret(r.result.value.pw)
  }
  return ''
}
interface FrameNode { frame: { id: string; url: string; securityOrigin?: string }; childFrames?: FrameNode[] }

async function viewport(st: TabState): Promise<{ width: number; height: number; dpr: number }> {
  const v = (await inWorld(st, '[innerWidth, innerHeight, devicePixelRatio]').catch(() => null))?.value
  const sane = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= 16_384
  if (Array.isArray(v) && sane(v[0]) && sane(v[1])) return { width: Math.round(v[0]), height: Math.round(v[1]), dpr: sane(v[2]) ? v[2] : 1 }
  return { width: 1280, height: 800, dpr: 1 }
}

// ------------------------------------------------------------------ the tools

async function exec(ctx: CallCtx, st: TabState, call: ParsedBrowserCall, pageUrl: string): Promise<ToolOut> {
  const title = async () => (await tabInfo(st.tabId)).title
  switch (call.tool) {
    case 'read_page': {
      const i = call.input
      const r = await page(st, `tree(${JSON.stringify({ filter: i.filter === 'interactive' ? 'interactive' : 'all', depth: i.depth ?? 30, refId: i.ref_id, maxChars: i.max_chars ?? 50_000, hidden: i.include_hidden === true })})`)
      if (r?.error) throw new ToolError(r.error)
      // the whole page as an action's outline reads it, not cut: the next change list is against what the AI read here
      if (r?.text && i.filter !== 'interactive' && !i.ref_id && !i.include_hidden && (i.depth ?? 30) === 30) rememberRead(outlineKey(ctx), st.tabId, r)
      return ok(`${pageUrl} — ${await title()}\n${r?.text || '(no elements)'}`)
    }
    case 'find': {
      const r = await page(st, `find(${JSON.stringify(call.input.query)})`)
      if (!r?.matches?.length) return ok(`No elements match "${call.input.query}". Try other words or read_page.`)
      return ok(`${r.matches.join('\n')}${r.more ? '\nMore than 20 matches; use a more specific query.' : ''}`)
    }
    case 'get_page_text': {
      const max = call.input.max_chars ?? 50_000
      const text = String((await page(st, 'text()')) ?? '').replace(/\n{3,}/g, '\n\n').trim()
      return ok(`${pageUrl} — ${await title()}\n\n${text.length > max ? `${text.slice(0, max)}\n… (truncated)` : text || '(no text)'}`)
    }
    case 'form_input': {
      const { ref, value } = call.input
      const held = await heldOverwrite(ctx, st, ref, 'set', pageUrl)
      if (held) return held
      const r = await page(st, `setValue(${JSON.stringify(ref)}, ${JSON.stringify(value)})`)
      if (!r?.ok) throw new ToolError(String(r?.error ?? `Could not set ${ref}.`).replace('in the browser pane', 'in their browser'))
      if (typeof value === 'string' && !asSecret(r.secret)) noteWritten(st.tabId, pageUrl, value)
      const secret = asSecret(r.secret)
      return ok(`Set ${ref}${r.name ? ` "${r.name}"` : ''} ${secret ? `: ${secretTyped(secret, String(value).length)}` : `to ${JSON.stringify(value)}`}`)
    }
    case 'javascript_tool': {
      // standalone: never on a banking, payment or crypto site, even one the person allowed (local-rules.ts)
      if (ctx.local && scriptRefused(pageUrl)) return err(SCRIPT_REFUSED)
      // a script can read what the page shows without the AI seeing it: the page's secrets are recorded first, so a
      // script that carries them elsewhere is stopped by the guard (taint.ts)
      await rememberPage(ctx, st, pageUrl)
      // from now on this document's requests to sites the person has not allowed fail (guard.ts)
      await markScripted(st)
      // replMode = DevTools console semantics: top-level await, last expression value; in the page's own world
      const r = await cdp<any>(st.target, 'Runtime.evaluate', { expression: call.input.text, replMode: true, awaitPromise: true, returnByValue: true, userGesture: false, timeout: 30_000 })
      if (r.exceptionDetails) return err(`Uncaught ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
      const v = r.result ?? { type: 'undefined' }
      const out = v.type === 'undefined' ? 'undefined' : v.value !== undefined ? (typeof v.value === 'string' ? v.value : JSON.stringify(v.value, null, 2)) : (v.description ?? v.type)
      return ok(out.length > 20_000 ? `${out.slice(0, 20_000)}\n… (truncated)` : out)
    }
    case 'read_console_messages': {
      const i = call.input
      await replayConsole(st)
      let rows = st.console.filter((m) => m.host === st.host)
      if (i.onlyErrors) rows = rows.filter((m) => m.level === 'error')
      if (i.pattern) rows = rows.filter((m) => m.text.includes(i.pattern!))
      const shown = rows.slice(-Math.min(200, i.limit ?? 50))
      if (!shown.length) return ok(`No console messages${i.pattern ? ` containing "${i.pattern}"` : ''} on ${st.host || 'this page'} since the AI started using this tab.`)
      return ok(shown.map((m) => `[${m.level}] ${m.text}`).join('\n'))
    }
    case 'read_network_requests': {
      const i = call.input
      if (ctx.local && scriptRefused(pageUrl)) return err(SCRIPT_REFUSED)
      if (i.requestId) {
        const entry = st.network.get(i.requestId)
        if (!entry) throw new ToolError(`No request ${i.requestId} on this page.`)
        const body = await cdp<{ body: string; base64Encoded: boolean }>(st.target, 'Network.getResponseBody', { requestId: entry.id }).catch(() => null)
        if (!body) throw new ToolError(`The body of ${i.requestId} is not available (not finished, or evicted).`)
        const text = body.base64Encoded ? new TextDecoder().decode(Uint8Array.from(atob(body.body), (c) => c.charCodeAt(0))) : body.body
        const shown = ctx.local ? maskTokens(text) : text
        // a body can come from another site's server: the secret is that site's and the page's
        await remember(ctx, [pageUrl, entry.url], shown)
        return ok(`${entry.method} ${redactUrl(entry.url)} → ${entry.status ?? 'pending'}\n\n${shown.length > 20_000 ? `${shown.slice(0, 20_000)}\n… (truncated)` : shown}`)
      }
      // method, address (auth values redacted), status and type: never headers or cookies
      let rows = [...st.network.values()].map((r) => ({ ...r, url: redactUrl(r.url) }))
      if (i.urlPattern) rows = rows.filter((r) => r.url.includes(i.urlPattern!))
      const shown = rows.slice(-(i.limit ?? 50))
      if (!shown.length) return ok('No network requests recorded for this page since the AI started using this tab.')
      return ok(shown.map((r) => `[${r.id}] ${r.method} ${r.url} → ${r.status ?? 'pending'} (${r.type})`).join('\n'))
    }
    case 'resize_window':
      return resize(st, call.input)
    case 'computer':
      return computer(ctx, st, call.input)
    case 'file_upload':
      return upload(ctx, st, call.input, pageUrl)
    default:
      return err(`${call.tool} cannot run here.`)
  }
}

/** The tab on screen in its own task window (screenshots need it; background tabs are throttled). */
async function front(tabId: number) {
  const t = await chrome.tabs.get(tabId)
  if (!t.active) {
    await chrome.tabs.update(tabId, { active: true })
    await sleep(250)
  }
}

async function screenshot(st: TabState, region?: number[], scale = 1): Promise<{ text: string; data: string }> {
  await front(st.tabId)
  const vp = await viewport(st)
  const metrics = await cdp<{ cssVisualViewport?: { pageX: number; pageY: number } }>(st.target, 'Page.getLayoutMetrics').catch(() => null)
  const px = metrics?.cssVisualViewport?.pageX ?? 0
  const py = metrics?.cssVisualViewport?.pageY ?? 0
  const fit = (v: number, max: number) => Math.min(Math.max(0, Math.round(v)), Math.max(1, Math.round(max)))
  let rect = { x: 0, y: 0, width: vp.width, height: vp.height }
  if (region) {
    const x0 = fit(Math.min(region[0], region[2]), vp.width - 1)
    const y0 = fit(Math.min(region[1], region[3]), vp.height - 1)
    const x1 = fit(Math.max(region[0], region[2]), vp.width)
    const y1 = fit(Math.max(region[1], region[3]), vp.height)
    rect = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }
  }
  // screenshots in CSS pixels so coordinates match; zoom keeps device pixels for small text
  const clipScale = region ? scale : scale / vp.dpr
  const shot = await cdp<{ data: string }>(st.target, 'Page.captureScreenshot', {
    format: 'jpeg', quality: 70, captureBeyondViewport: false,
    clip: { x: px + rect.x, y: py + rect.y, width: rect.width, height: rect.height, scale: clipScale },
  })
  if (!shot?.data) throw new ToolError('The tab could not be photographed (its window may be minimized). Read it with read_page or get_page_text, or ask the user to show the window.')
  const size = region ? `region (${region.join(', ')}) magnified` : `viewport ${vp.width}x${vp.height}`
  const note = scale < 1 ? ` · image scaled to ${Math.round(scale * 100)}%; coordinates stay in the ${vp.width}x${vp.height} frame` : ''
  return { text: `Screenshot · ${size}${note}`, data: shot.data }
}

async function point(st: TabState, input: BrowserToolInput['computer']): Promise<{ x: number; y: number; name?: string }> {
  if (input.ref) {
    const c = await page(st, `center(${JSON.stringify(input.ref)})`)
    if (!c) throw new ToolError(`No element ${input.ref} on the page (it may have changed). Call read_page or find again.`)
    await sleep(50) // let scrollIntoView land
    return { x: c.x, y: c.y, name: c.name }
  }
  const c = input.coordinate
  if (!c) throw new ToolError(`${input.action} needs coordinate [x, y] or ref.`)
  return { x: c[0], y: c[1] }
}

const mouse = (st: TabState, type: string, x: number, y: number, extra: Record<string, unknown> = {}) =>
  cdp(st.target, 'Input.dispatchMouseEvent', { type, x, y, ...extra })

/** where the pointer last was on each tab: the next move starts there, as a hand's would */
const pointers = new WeakMap<TabState, Point>()
const wire = (st: TabState) => (method: string, params: Record<string, unknown>) =>
  method === 'Input.insertText' ? cdp(st.target, 'Input.insertText', params) : method === 'Input.dispatchKeyEvent' ? cdp(st.target, 'Input.dispatchKeyEvent', params) : cdp(st.target, 'Input.dispatchMouseEvent', params)

async function click(st: TabState, p: { x: number; y: number }, button: 'left' | 'right', clickCount: number, modifiers: number) {
  pointers.set(st, await clickAt(wire(st), (ms) => sleep(ms), Math.random, pointers.get(st), p, button, clickCount, modifiers))
}

async function key(st: TabState, combo: string) {
  const { def, modifiers, command } = parseKeyCombo(combo)
  const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, nativeVirtualKeyCode: def.keyCode, modifiers }
  await cdp(st.target, 'Input.dispatchKeyEvent', {
    type: def.text ? 'keyDown' : 'rawKeyDown',
    ...base,
    ...(def.text ? { text: def.text, unmodifiedText: def.text } : {}),
    ...(command ? { commands: [command] } : {}),
  })
  await cdp(st.target, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}

async function computer(ctx: CallCtx, st: TabState, input: BrowserToolInput['computer']): Promise<ToolOut> {
  const action = input.action
  const modifiers = input.modifiers ? input.modifiers.split('+').reduce((m, k) => m | (MOD_BITS[k.trim().toLowerCase()] ?? 0), 0) : 0
  switch (action) {
    case 'screenshot':
    case 'zoom': {
      if (action === 'zoom' && !input.region) throw new ToolError('zoom needs region [x0, y0, x1, y1].')
      const s = await screenshot(st, action === 'zoom' ? input.region : undefined, input.scale ?? 1)
      return ok(`${s.text}${input.save_to_disk ? '\nThe image is shown to the user in the chat.' : ''}`, [
        { type: 'image', data: s.data, mimeType: 'image/jpeg', ...(input.save_to_disk ? { share: true } : {}) },
      ])
    }
    case 'left_click':
    case 'right_click':
    case 'double_click':
    case 'triple_click': {
      const p = await point(st, input)
      if (action !== 'right_click') {
        const held = await heldAccount(ctx, st, p)
        if (held) return held
      }
      const count = action === 'double_click' ? 2 : action === 'triple_click' ? 3 : 1
      await click(st, p, action === 'right_click' ? 'right' : 'left', count, modifiers)
      return ok(`${action.replace('_', ' ')} at (${Math.round(p.x)}, ${Math.round(p.y)})${p.name ? ` on "${p.name}"` : ''}`)
    }
    case 'hover': {
      const p = await point(st, input)
      pointers.set(st, await movePointer(wire(st), (ms) => sleep(ms), Math.random, pointers.get(st), p))
      return ok(`Hovered at (${Math.round(p.x)}, ${Math.round(p.y)})${p.name ? ` over "${p.name}"` : ''}`)
    }
    case 'type': {
      if (typeof input.text !== 'string') throw new ToolError('type needs text.')
      const url = (await tabInfo(st.tabId)).url
      const held = await heldOverwrite(ctx, st, null, 'type', url)
      if (held) return held
      // a new line in the text presses Enter (a chat box sends on it)
      if (/[\r\n]/.test(input.text)) {
        const sends = await heldAccount(ctx, st, 'enter')
        if (sends) return sends
      }
      const secret = await passwordFocused(st)
      await typeText(wire(st), (ms) => sleep(ms, ctx.abort.signal), Math.random, input.text)
      if (!secret) for (const line of input.text.split(/[\r\n]+/)) noteWritten(st.tabId, url, line)
      return ok(secret ? `Typed ${secretTyped(secret, input.text.length)}` : `Typed ${JSON.stringify(input.text)}`)
    }
    case 'key': {
      const text = input.text?.trim()
      if (!text) throw new ToolError('key needs keys in text, e.g. "Enter" or "cmd+a".')
      const keys = text.split(/\s+/)
      if (keys.some((k) => /^(cmd|ctrl|meta|control)\+(=|-|0|\+)$/i.test(k))) throw new ToolError('Page zoom shortcuts are not supported; use the zoom action instead.')
      if (keys.length * (input.repeat ?? 1) > MAX_KEY_PRESSES) throw new ToolError(`At most ${MAX_KEY_PRESSES} key presses per call (keys × repeat); use type for text.`)
      for (const k of keys) parseKeyCombo(k) // throws on unknown keys before anything is pressed
      if (keys.some(isEnterKey)) {
        const held = await heldAccount(ctx, st, 'enter')
        if (held) return held
      }
      const repeat = input.repeat ?? 1
      for (let i = 0; i < repeat; i++) {
        for (const k of keys) {
          if (ctx.cancelled) throw new ToolError('Stopped.')
          await key(st, k)
        }
      }
      return ok(`Pressed ${text}${repeat > 1 ? ` ×${repeat}` : ''}`)
    }
    case 'scroll': {
      const vp = await viewport(st)
      const c = input.coordinate ?? [vp.width / 2, vp.height / 2]
      const ticks = input.scroll_amount ?? 3
      const dir = input.scroll_direction ?? 'down'
      const px = ticks * 100
      await wheel(wire(st), (ms) => sleep(ms, ctx.abort.signal), Math.random, { x: c[0], y: c[1] }, dir === 'left' ? -px : dir === 'right' ? px : 0, dir === 'up' ? -px : dir === 'down' ? px : 0)
      await sleep(100, ctx.abort.signal) // the scroll lands; settle() waits for what it loads
      return ok(`Scrolled ${dir} ${ticks} ticks at (${Math.round(c[0])}, ${Math.round(c[1])})`)
    }
    case 'scroll_to': {
      if (!input.ref) throw new ToolError('scroll_to needs ref.')
      const p = await point(st, input)
      return ok(`Scrolled ${input.ref} into view; it is now at (${Math.round(p.x)}, ${Math.round(p.y)}).`)
    }
    case 'left_click_drag': {
      const s = input.start_coordinate
      const e = input.coordinate
      if (!s || !e) throw new ToolError('left_click_drag needs start_coordinate and coordinate.')
      const from = { x: s[0], y: s[1] }
      const to = { x: e[0], y: e[1] }
      await mouse(st, 'mouseMoved', from.x, from.y)
      await mouse(st, 'mousePressed', from.x, from.y, { button: 'left', clickCount: 1, buttons: 1 })
      for (let i = 1; i <= 12; i++) await mouse(st, 'mouseMoved', from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12, { buttons: 1 })
      await mouse(st, 'mouseReleased', to.x, to.y, { button: 'left', clickCount: 1 })
      return ok(`Dragged from (${from.x}, ${from.y}) to (${to.x}, ${to.y})`)
    }
    case 'wait': {
      // up to `duration`: it ends once the page's document is ready and has not changed for a second (and it is no bot
      // check page); a page that cannot be watched (no page script there) gets the whole time
      const sec = input.duration ?? 1
      const t0 = Date.now(), until = t0 + sec * 1000
      let early = false
      while (Date.now() < until && !ctx.cancelled) {
        const settled = await quiet(st, WAIT_QUIET_MS, until - Date.now(), ctx.abort.signal)
        if (!settled) break
        const title = (await tabInfo(st.tabId).catch(() => ({ title: '' }))).title
        if (st.domReady && !(await isCheckPage(st, title))) { early = true; break }
        await sleep(Math.min(500, Math.max(0, until - Date.now())), ctx.abort.signal)
      }
      if (!early) await sleep(Math.max(0, until - Date.now()), ctx.abort.signal)
      const took = Math.round((Date.now() - t0) / 100) / 10
      return ok(early && took < sec - 0.2 ? `Waited ${took}s: the page had loaded and stopped changing (asked for up to ${sec}s)` : `Waited ${sec}s`)
    }

  }
}

async function resize(st: TabState, input: BrowserToolInput['resize_window']): Promise<ToolOut> {
  const notes: string[] = []
  if (input.colorScheme) {
    await cdp(st.target, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: input.colorScheme }] })
    notes.push(`prefers-color-scheme: ${input.colorScheme}`)
  }
  let size: { width: number; height: number; mobile: boolean } | null | undefined
  if (input.preset) size = PRESETS[input.preset]
  else if (input.width !== undefined || input.height !== undefined) {
    if (!(input.width && input.height)) throw new ToolError('Custom sizes need both width and height.')
    size = { width: input.width, height: input.height, mobile: input.width < 768 }
  }
  if (size === null) {
    await cdp(st.target, 'Emulation.clearDeviceMetricsOverride')
    await cdp(st.target, 'Emulation.setTouchEmulationEnabled', { enabled: false })
    await cdp(st.target, 'Emulation.setUserAgentOverride', { userAgent: navigator.userAgent })
    notes.push('viewport back to the window size')
  } else if (size) {
    await cdp(st.target, 'Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 0, mobile: size.mobile })
    await cdp(st.target, 'Emulation.setTouchEmulationEnabled', { enabled: size.mobile, maxTouchPoints: size.mobile ? 5 : 1 })
    if (size.mobile) await cdp(st.target, 'Emulation.setUserAgentOverride', { userAgent: MOBILE_UA })
    notes.push(`viewport ${size.width}x${size.height}${size.mobile ? ' (mobile device: touch + Android user agent; reload so load-time checks re-run)' : ''}`)
  }
  if (!notes.length) throw new ToolError('Pass a preset, width and height, or colorScheme.')
  return ok(`Tab ${aiTabId(st.tabId)}: ${notes.join('; ')}. The emulation ends when the AI stops using this tab.`)
}

// ------------------------------------------------------------------ file_upload

const MIME: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', zip: 'application/zip', mp4: 'video/mp4', mp3: 'audio/mpeg',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', hwp: 'application/x-hwp',
}
const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? ''

function toB64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/**
 * file_upload (docs/decisions/20261126-browser-file-upload.md): fetch each ticket from the team server with the link
 * token, check its size and sha256, and put the files into the page (main frame only): the file field behind the ref,
 * else the picker its click opens (taken over: no window opens), else a drop there. The page must still be the site
 * the person allowed for this call.
 */
async function upload(ctx: CallCtx, st: TabState, input: BrowserToolInput['file_upload'], pageUrl: string): Promise<ToolOut> {
  const link = live.link
  if (!link) throw new ToolError('This Chrome is not connected to the team; nothing was attached.')
  if (!input.ref && !input.coordinate) throw new ToolError('file_upload needs ref (or coordinate) of the file field, or of the button or area that opens the file picker. Find it with read_page or find.')
  if (input.ref && !(await page(st, `describe(${JSON.stringify(input.ref)})`))) throw new ToolError(`No element ${input.ref} on the page (it may have changed). Call read_page or find again.`)
  const total = input.files.reduce((n, f) => n + f.size, 0)
  if (total > CHROME_UPLOAD_MAX_BYTES) throw new ToolError(`These files are ${Math.ceil(total / 1024 / 1024)} MB together; at most 25 MB can be attached in one call in Chrome. Attach fewer or smaller files, or ask the user to attach them.`)
  const site = new URL(pageUrl).host
  const samePage = async () => {
    const now = (await tabInfo(st.tabId)).url
    let host = ''
    try { host = new URL(now).host } catch { host = '' }
    if (host !== site) throw new ToolError('The page moved to another site; nothing was attached. Take a screenshot and try again.')
  }
  const files: { name: string; b64: string; type: string }[] = []
  for (const f of input.files) {
    if (ctx.cancelled) throw new ToolError('Stopped.')
    const gone = new ToolError(`"${f.name}" could not be fetched from the team server (the user can no longer send it, or the call took too long); nothing was attached. Call file_upload again.`)
    let res: Response
    try {
      res = await fetch(`${link.origin}/api/chrome/uploads/${encodeURIComponent(f.ticket)}`, { headers: { Authorization: `Bearer ${link.token}` }, signal: ctx.abort.signal, credentials: 'omit', cache: 'no-store' })
    } catch {
      throw gone
    }
    if (!res.ok) throw gone
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length !== f.size || (await sha256Hex(bytes)) !== f.sha256) throw new ToolError(`"${f.name}" did not arrive as the server sent it (its size or checksum differs); nothing was attached. Call file_upload again.`)
    const name = cleanUploadName(f.name)
    files.push({ name, b64: toB64(bytes), type: mimeOf(name) })
  }
  await samePage()
  let done: UploadHow | null = null
  const tried: string[] = []
  for (const way of uploadOrder(input.how)) {
    if (ctx.cancelled) throw new ToolError('Stopped.')
    const r = await uploadBy(way, ctx, st, input, files, samePage)
    if (r === true) {
      done = way
      break
    }
    tried.push(r)
  }
  if (!done) throw new ToolError(`Nothing was attached: ${tried.join('; ')}. Read the page again and give the ref of the file field or of the button that opens the file picker${input.how && input.how !== 'auto' ? ', or try without how' : ''}.`)
  const n = files.length
  const via = done === 'input' ? "through the page's file field" : done === 'chooser' ? 'through the file picker the click opened' : 'as a drop on that spot'
  const check = done === 'drop' ? ' A drop cannot be checked from here: take a screenshot to see whether the page took them.' : ' Take a screenshot to check they show in the page.'
  return ok(`Attached ${n} file${n === 1 ? '' : 's'} to ${site.replace(/^www\./, '')} (${files.map((f) => f.name).join(', ')}) ${via}.${check} The page's own button sends them; sending still needs the user's OK.`)
}

async function uploadBy(way: UploadHow, ctx: CallCtx, st: TabState, input: BrowserToolInput['file_upload'], files: { name: string; b64: string; type: string }[], samePage: () => Promise<void>): Promise<true | string> {
  const n = files.length
  const oneFile = () => new ToolError(`That file field takes one file, and this call has ${n}. Attach one file per call (when the page offers a new field after each), or ask the user to attach the rest.`)
  const put = async (objectId: string): Promise<true | string> => {
    await samePage()
    const r = await cdp<any>(st.target, 'Runtime.callFunctionOn', { objectId, functionDeclaration: PUT_FILES, arguments: [{ value: files }], returnByValue: true })
    void cdp(st.target, 'Runtime.releaseObject', { objectId }).catch(() => {})
    const v = r?.result?.value ?? {}
    if (v.error === 'frame' || v.error === 'notfile') throw new ToolError(OTHER_FRAME)
    if (v.error === 'disabled') return 'the file field is turned off on the page right now'
    if (v.error === 'one') throw oneFile()
    return v.n === n ? true : 'the file field did not take the files'
  }
  if (way === 'input') {
    const c = input.coordinate
    const expr = input.ref ? `window.__claude.uploadTarget(${JSON.stringify(input.ref)})` : `window.__claude.uploadTargetAt(${Number(c![0])}, ${Number(c![1])})`
    const r = await inWorld(st, expr, false).catch(() => null)
    if (r?.subtype !== 'node' || !r.objectId) return 'no file field behind it'
    return put(r.objectId)
  }
  const p = input.ref ? await point(st, { action: 'left_click', ref: input.ref }) : { x: input.coordinate![0], y: input.coordinate![1] }
  // a click or a drop goes to whatever frame is under the point: never one of another origin
  const owner = (await inWorld(st, `${POINT_OWNER}(${Number(p.x)}, ${Number(p.y)}, 'set')`).catch(() => null))?.value ?? 'frame'
  if (owner !== 'ok' && owner !== 'none') throw new ToolError(OTHER_FRAME)
  if (owner === 'none') return 'nothing is at that spot'
  if (way === 'chooser') {
    await intercept(st)
    if (!st.intercepting) return 'file pickers cannot be taken over on this page'
    let timer: ReturnType<typeof setTimeout> | undefined
    const opened = new Promise<{ backendNodeId: number; mode: string; frameId: string; child: boolean } | null>((resolve) => {
      st.chooser = resolve
      timer = setTimeout(() => resolve(null), CHOOSER_WAIT_MS)
      ctx.abort.signal.addEventListener('abort', () => resolve(null), { once: true })
    })
    try {
      await click(st, p, 'left', 1, 0)
      const c = await opened
      if (!c) return 'its click opened no file picker'
      if (c.child || c.frameId !== st.mainFrameId) throw new ToolError(OTHER_FRAME)
      if (c.mode === 'selectSingle' && n > 1) throw oneFile()
      const node = await cdp<any>(st.target, 'DOM.resolveNode', { backendNodeId: c.backendNodeId, executionContextId: await world(st) }).catch(() => null)
      if (!node?.object?.objectId) return "the file picker's field was gone"
      return put(node.object.objectId)
    } finally {
      clearTimeout(timer)
      st.chooser = undefined
    }
  }
  await samePage()
  const contextId = await world(st)
  const r = await cdp<any>(st.target, 'Runtime.callFunctionOn', { executionContextId: contextId, functionDeclaration: DROP_FILES, arguments: [{ value: files }, { value: p.x }, { value: p.y }], returnByValue: true }).catch(() => null)
  return r?.result?.value === 'ok' ? true : 'the drop target was gone'
}
