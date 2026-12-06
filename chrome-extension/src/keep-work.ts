// The person's work in the AI's tabs (r4/test-H, 2026-12-06): a task window that holds unsent input is kept when the
// task ends ("fill it in and leave it open for me"), a field that already holds text the task did not write is not
// replaced on the first try (a site restored the person's autosaved draft into the AI's form), and the account a page
// is signed in as is said when it can be seen cheaply (a site signed in with two accounts). All silent: no question for
// the person (owner rule A); a hold is one tool error that tells the AI what to check, and the same call again goes on.
// The page expressions run in an isolated world (the page cannot see or change them); no site has rules of its own.

/** Changed form fields of the page (value, checked or selection not what the page loaded with; passwords and search
 * boxes left out) and whether the page had user activation (Chrome asks "Leave site?" only then). */
export const UNSENT_EXPR = `(() => {
  const skip = /^(hidden|submit|button|reset|image|file|search|password|range|color)$/;
  let fields = 0;
  for (const el of document.querySelectorAll('input, textarea, select')) {
    if (el.disabled || !el.getClientRects().length) continue;
    if (el.tagName === 'SELECT') {
      if (el.multiple) continue;
      let def = Array.from(el.options).findIndex((o) => o.defaultSelected);
      if (def < 0) def = 0;
      if (el.options.length && el.selectedIndex !== def) fields++;
      continue;
    }
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (el.tagName === 'INPUT' && skip.test(type)) continue;
    if (type === 'checkbox' || type === 'radio') { if (el.checked !== el.defaultChecked) fields++; continue; }
    if (el.value !== el.defaultValue && el.value.trim() !== '') fields++;
  }
  return { fields, active: !!(navigator.userActivation && navigator.userActivation.hasBeenActive) };
})()`

/** A tab holds unsent input: changed fields, or a "Leave site?" handler on a page someone acted in. */
export const holdsUnsent = (r: { fields?: unknown; active?: unknown } | null | undefined, beforeUnload: boolean): boolean =>
  !!r && ((typeof r.fields === 'number' && r.fields > 0) || (r.active === true && beforeUnload))

/** The text field a write goes to (a ref, or the focused element for typing): its ref, name and current text. null:
 * no text field (a checkbox, a select, a password or card field: never shown). */
export const FIELD_EXPR = `((r) => {
  const c = window.__claude;
  let el = r ? c.get(r) : document.activeElement;
  while (!r && el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el) return null;
  const type = (el.getAttribute('type') || '').toLowerCase();
  const ac = el.getAttribute('autocomplete') || '';
  let text;
  if (el.tagName === 'TEXTAREA') text = el.value;
  else if (el.tagName === 'INPUT') {
    if (/^(checkbox|radio|hidden|submit|button|reset|image|file|password|range|color)$/.test(type) || /password|cc-/i.test(ac)) return null;
    text = el.value;
  } else if (el.isContentEditable) text = el.innerText;
  else return null;
  const d = c.describe(c.ref(el));
  return { ref: c.ref(el), name: d ? d.name : '', len: text.trim().length, start: text.replace(/\\s+/g, ' ').trim().slice(0, 60) };
})`

/** text shorter than this is not held (a prefilled name, a "Re:" subject) */
export const OVERWRITE_MIN_CHARS = 20

export interface FieldNow { ref: string; name?: string; len: number; start: string }

/** What the AI is told the first time it would replace text this task did not write in a field (null: go on). */
export function overwriteHold(f: FieldNow | null | undefined, how: 'set' | 'type'): string | null {
  if (!f || typeof f.len !== 'number' || f.len < OVERWRITE_MIN_CHARS) return null
  const field = `${f.ref}${f.name ? ` "${f.name}"` : ''}`
  return `Not ${how === 'set' ? 'set' : 'typed'}: ${how === 'set' ? field : `the focused field ${field}`} already holds ${f.len} characters this task did not write (starts "${f.start}${f.len > f.start.length ? '…' : ''}"). It may be the user's own unsaved draft that the site restored here; replacing it deletes it on sites that autosave drafts. Tell the user, or use another form; to ${how === 'set' ? 'replace' : 'type into'} it anyway, repeat this call.`
}

/** The account the page is signed in as, when its top bar shows one: an email in an account control's accessible name,
 * tooltip or picture text, else in the top bar's own text ('' when none). Mail links and the page's main content are
 * left out. */
export const ACCOUNT_EXPR = `(() => {
  const re = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}/;
  const topBar = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < 120; };
  const away = (el) => !!el.closest('a[href^="mailto:" i], main, article, [role="main"], [role="article"], form, [contenteditable=""], [contenteditable="true"]');
  for (const el of document.querySelectorAll('[aria-label*="@"], [title*="@"], img[alt*="@"]')) {
    if (away(el) || !topBar(el)) continue;
    const m = ((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('title') || '') + ' ' + (el.getAttribute('alt') || '')).match(re);
    if (m) return m[0].toLowerCase();
  }
  if (!document.body) return '';
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.data.includes('@') ? 1 : 3) });
  for (let n, i = 0; (n = w.nextNode()) && i < 200; i++) {
    const el = n.parentElement;
    if (!el || away(el) || !topBar(el)) continue;
    const m = n.data.match(re);
    if (m) return m[0].toLowerCase();
  }
  return '';
})()`

/** A click at (x, y) lands on a button that may send or change something: a button or submit control, not a menu
 * opener and not the account control itself (switching accounts is never held). */
export const ACTION_AT_EXPR = `((x, y) => {
  let el = document.elementFromPoint(x, y);
  while (el && el.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
  const b = el && el.closest('button, [role="button"], input[type="submit" i], input[type="button" i], input[type="image" i]');
  if (!b || b.hasAttribute('aria-haspopup') || b.hasAttribute('aria-expanded')) return false;
  return !((b.getAttribute('aria-label') || '') + (b.getAttribute('title') || '')).includes('@');
})`

/** Enter in a one-line field sends its form (a textarea takes a new line) */
export const ENTER_SENDS_EXPR = `(() => {
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  return !!el && el.tagName === 'INPUT' && !!el.form;
})()`

/** The accounts each run saw on its pages, and the ones its one hold was spent on (newest runs only). */
interface RunAccounts { seen: string[]; held: string[] }
const accounts = new Map<string, RunAccounts>()

function forRun(runId: string): RunAccounts {
  let a = accounts.get(runId)
  if (!a) {
    a = { seen: [], held: [] }
    accounts.set(runId, a)
    if (accounts.size > 64) accounts.delete(accounts.keys().next().value!)
  }
  return a
}

/** A page of this run is signed in as `email`. */
export function sawAccount(runId: string, email: string): void {
  if (!email) return
  const a = forRun(runId)
  if (!a.seen.includes(email)) a.seen = [...a.seen, email].slice(-8)
}

/** What the AI is told before its first action that may send something as `email` when this run saw another account
 * on its pages before (null: go on). Each account is held once per run. */
export function accountHold(runId: string, email: string): string | null {
  if (!email) return null
  const a = forRun(runId)
  const other = [...a.seen].reverse().find((e) => e !== email)
  sawAccount(runId, email)
  if (!other || a.held.includes(email)) return null
  a.held.push(email)
  return `Not done yet: this page is signed in as ${email}, but this task saw ${other} on an earlier page. If the user meant ${other} here, switch accounts on this page first (its account menu, or the site's account link); if ${email} is right, repeat this call.`
}

/** The line a result carries when the page shows its signed-in account. */
export const accountLine = (email: string) => (email ? `Signed in on this page as ${email}.` : '')

export function forgetAccounts(): void {
  accounts.clear()
}
