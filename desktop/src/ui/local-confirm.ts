// The app's own "Connect this program?" window with a field for each value the program needs (main/local-confirm-
// window.ts opens it; the words come finished from common/local-confirm.ts). This page only draws them and gives back
// yes with the typed values, or no, through its preload (preload/local-confirm.ts); the main process checks the answer.
import type { LocalConfirmView } from '../common/local-confirm'

const api = (window as unknown as { trinaLocalConfirm: { view(): LocalConfirmView | null; answer(yes: boolean, values: Record<string, string>): void } }).trinaLocalConfirm

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  e.append(...kids)
  return e
}

function render(v: LocalConfirmView) {
  document.documentElement.lang = v.locale
  document.title = v.title
  const root = document.getElementById('root')!
  const title = el('h1', 'consent-title', v.message)
  title.id = 'lc-title'
  const sub = el('p', 'consent-sub', v.from)
  sub.id = 'lc-sub'
  const head = el('header', 'consent-head', el('div', 'consent-head-text', title, sub))
  // the exact command (each secret as ••••) and the program it starts
  const cmd = el('pre', 'lc-command', v.lines.join('\n'))
  cmd.dataset.testid = 'local-confirm-command'
  const program = el('p', 'lc-program', v.program)
  const form = el('form', 'lc-fields')
  form.setAttribute('aria-label', v.fieldsLabel)
  const inputs: HTMLInputElement[] = []
  for (const name of v.fields) {
    const input = el('input', '')
    input.type = 'password'
    input.name = name
    input.autocomplete = 'off'
    input.spellcheck = false
    input.required = true
    input.maxLength = 8000
    input.dataset.testid = `local-confirm-field-${name}`
    const label = el('label', 'lc-field', el('span', 'lc-field-name', name), input)
    form.append(label)
    inputs.push(input)
  }
  const hint = el('p', 'lc-hint', v.fieldHint)
  const fine = el('p', 'consent-fine', v.detail)

  const no = el('button', 'consent-no', v.cancel)
  no.type = 'button'
  no.dataset.testid = 'local-confirm-cancel'
  no.addEventListener('click', () => api.answer(false, {}))
  const yes = el('button', 'primary consent-yes', v.connect)
  yes.type = 'button'
  yes.dataset.testid = 'local-confirm-connect'
  const filled = () => inputs.every((i) => i.value.trim().length > 0)
  const sync = () => { yes.disabled = !filled() }
  for (const i of inputs) i.addEventListener('input', sync)
  sync()
  const send = () => { if (filled()) api.answer(true, Object.fromEntries(inputs.map((i) => [i.name, i.value.trim()]))) }
  yes.addEventListener('click', send)
  form.addEventListener('submit', (e) => { e.preventDefault(); send() })
  const foot = el('footer', 'consent-foot', no, yes)

  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-labelledby', 'lc-title')
  root.setAttribute('aria-describedby', 'lc-sub')
  root.replaceChildren(head, el('div', 'consent-body-scroll', cmd, program, form, hint, fine), foot)
  ;(inputs[0] ?? no).focus()
}

addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'Escape') { e.preventDefault(); api.answer(false, {}) }
})
const view = api?.view()
if (view) render(view)
