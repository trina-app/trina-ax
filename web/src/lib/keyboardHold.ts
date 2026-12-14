// The keyboard for a field that shows after a tap (phone review 12-11: 댓글 달기 opened the comments with no caret and
// no keyboard). iOS (Safari, and the iPhone app's web view) raises the keyboard only for a focus made inside the tap's
// own handler; the comment box is drawn after it. holdKeyboard(), called in that handler, focuses a hidden field at
// once so the keyboard comes up; the field drawn next takes the focus over (the keyboard stays up), and the hidden one
// goes. On a touch screen only; elsewhere it does nothing.

/** Focus a hidden field now, so the keyboard is up for the field the tap opens; gone once another field takes the
 * focus, or after `ms`. */
export function holdKeyboard(ms = 1500): void {
  if (typeof document === 'undefined' || !window.matchMedia?.('(pointer: coarse)').matches) return
  const el = document.createElement('input')
  el.type = 'text'
  el.tabIndex = -1
  el.setAttribute('aria-hidden', 'true')
  el.setAttribute('data-keyboard-hold', '')
  // (16 px: iOS zooms the page into a smaller field)
  el.className = 'pointer-events-none fixed top-0 left-0 size-px border-0 p-0 text-base opacity-0'
  document.body.appendChild(el)
  el.focus({ preventScroll: true })
  let timer: ReturnType<typeof setTimeout> | null = null
  const done = () => {
    document.removeEventListener('focusin', took)
    if (timer) clearTimeout(timer)
    el.remove()
  }
  const took = (e: FocusEvent) => { if (e.target !== el) done() }
  document.addEventListener('focusin', took)
  timer = setTimeout(done, ms)
}
