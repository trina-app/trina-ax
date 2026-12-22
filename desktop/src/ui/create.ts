// The create screens of the first-run screen (docs/decisions/20261126-desktop-create-team.md): S2 sign in in the
// browser, S3 name your team, S4 starting, and the state lines. The main process runs the flow (main/create-team.ts)
// and says which screen to show; these only draw it and name the button that was pressed. Lean on purpose: one
// primary button per screen, Back always.
import { HEARD_FROM_ANSWERS, HEARD_FROM_OTHER_MAX, suggestTeamSlug, teamSlugOk, type HeardFromAnswer } from '@mycel/shared/cloud-protocol/owner-claim'
import { freePlanLines, slugSuffix, startSteps, teamHost, type CreateView } from '../common/create-team'
import type { UiKey } from '../common/i18n'
import { h, tr, ui } from './dom'

type Ctx = { store: boolean; teams: boolean; rerender: () => void }

/** the name screen's own typing (kept while the screen redraws) */
const form = { name: '', slug: null as string | null, editing: false, agreed: false, agreedAt: 0, suffix: slugSuffix(), heard: null as HeardFromAnswer | null, heardOther: '' }
let formFor: CreateView | null = null

const slugNow = () => form.slug ?? suggestTeamSlug(form.name, form.suffix)

export function createScreen(v: CreateView, ctx: Ctx): HTMLElement {
  if (v.screen === 'name') {
    // a new name screen (not a redraw of the same one): fresh typing; an address the console refused opens for editing
    if (formFor?.screen !== 'name') Object.assign(form, { name: '', slug: null, editing: false, agreed: false, agreedAt: 0, suffix: slugSuffix(), heard: null, heardOther: '' })
    if (v.slugError && !form.editing) {
      form.editing = true
      form.slug = slugNow()
    }
  }
  formFor = v
  switch (v.screen) {
    case 'signin': return signIn(v)
    case 'name': return nameTeam(v, ctx)
    case 'starting': return starting(v, ctx)
    case 'notice': return notice(v)
    default: return h('section', { class: 'card' })
  }
}

/** the last input was a key press (not a click or a tap): a button the app focuses then shows its ring */
let byKey = false
document.addEventListener('keydown', () => { byKey = true }, true)
document.addEventListener('pointerdown', () => { byKey = false }, true)

/** the keyboard to the new screen's first control; a button the app picked itself (Continue with Google, Back) without
 * the focus ring after a click, as welcome.ts quietFocus: the thick ring around Google's button read as an error. After
 * a key press (Enter on the screen before) the ring shows, so a keyboard user sees where they are. */
export function focusCreate(v: CreateView) {
  const id = v.screen === 'name' ? (v.slugError ? 'team-slug' : 'team-name') : v.screen === 'signin' && v.step === 'code' ? 'signin-code' : null
  const el = id ? document.getElementById(id) : document.querySelector<HTMLElement>('.create [data-autofocus]')
  el?.focus(el instanceof HTMLButtonElement ? ({ focusVisible: byKey } as FocusOptions) : undefined)
}

const card = (testid: string, title: string, ...children: (Node | string | null)[]) =>
  h('section', { class: 'card create', 'aria-labelledby': 'create-title', 'data-testid': testid }, h('div', { class: 'brand' }, tr('app.name')), h('h1', { id: 'create-title' }, title), ...children)

const back = (primary = false) => h('button', { type: 'button', class: primary ? 'primary' : undefined, 'data-testid': 'create-back', 'data-autofocus': primary, onclick: () => ui.create.cancel() }, tr('nav.back'))

/** S2's typing (kept while the screen redraws) */
const signForm = { email: '', code: '', mfa: '' }

const SIGNIN_ERROR: Record<NonNullable<Extract<CreateView, { screen: 'signin' }>['error']>, UiKey> = {
  cancelled: 'signin.cancelled', expired: 'signin.expired', offline: 'signin.offline', emailInvalid: 'signin.emailInvalid',
  codeInvalid: 'signin.codeInvalid', codeExpired: 'signin.codeExpired', tooMany: 'signin.tooMany', failed: 'signin.failed',
  mfaRequired: 'signin.mfaBody', mfaInvalid: 'signin.mfaInvalid', mfaSetup: 'signin.mfaSetup',
}

/** "By continuing you agree to the Terms and Privacy." with the console's two pages */
const agreeLine = () =>
  h(
    'p',
    { class: 'note legal-line', 'data-testid': 'signin-agree' },
    tr('signin.agree'),
    ' ',
    h('button', { type: 'button', class: 'inline', 'data-testid': 'signin-terms', onclick: () => ui.welcome.openLink('consoleTerms') }, tr('signin.terms')),
    ' · ',
    h('button', { type: 'button', class: 'inline', 'data-testid': 'signin-privacy', onclick: () => ui.welcome.openLink('consolePrivacy') }, tr('signin.privacy')),
  )

const SVG = 'http://www.w3.org/2000/svg'
/** Google's standard colour "G" (the four-colour mark), never recoloured or stretched: the web app's GoogleMark
 * (web/src/components/GoogleButton.tsx). The Google button is Google's own (ui.css button.google), as on the web
 * sign-in page (owner, 2026-12-15: "구글 버튼도 이상하고": a plain text button with no mark). */
function googleMark(): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  for (const [k, v] of Object.entries({ viewBox: '0 0 48 48', width: '18', height: '18', 'aria-hidden': 'true', focusable: 'false', 'data-testid': 'google-mark' })) svg.setAttribute(k, v)
  for (const [fill, d] of [
    ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
    ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
    ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
    ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z'],
  ]) {
    const path = document.createElementNS(SVG, 'path')
    path.setAttribute('fill', fill!)
    path.setAttribute('d', d!)
    svg.append(path)
  }
  return svg
}

/**
 * S2, three steps. `choose`: [Continue with Google] (the system browser: Google allows no sign-in inside an app's own
 * window) or, in the app with no browser, an e-mail and [Send code]. `browser`: "Continue in your browser to sign in."
 * [Cancel]. `code`: the 6-digit code, "Send again", "Use another email". Back always; the terms line under it.
 */
function signIn(v: Extract<CreateView, { screen: 'signin' }>) {
  const title = v.again ? tr('signin.againTitle') : tr('signin.title')
  const why = v.error ? h('p', { class: 'error', role: 'alert', 'data-testid': 'create-error' }, tr(SIGNIN_ERROR[v.error])) : null
  if (v.step === 'browser') {
    return card(
      'create-signin-view',
      title,
      h('p', { class: 'waking-title', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), tr('signin.body')),
      h('div', { class: 'actions' }, h('button', { type: 'button', 'data-autofocus': true, 'data-testid': 'create-cancel', onclick: () => ui.create.cancel() }, tr('welcome.cancel'))),
    )
  }
  if (v.step === 'mfa') {
    // the console's second factor (CASA 3.3.1): the mail code was right; now the authenticator app's 6 digits
    return card(
      'create-signin-view',
      tr('signin.mfaTitle'),
      h('p', { class: 'sub' }, tr('signin.mfaBody')),
      h(
        'form',
        { onsubmit: (e: Event) => { e.preventDefault(); ui.create.verifyMfa(signForm.mfa) } },
        h('label', { for: 'signin-mfa', class: 'field-label' }, tr('signin.mfaLabel')),
        h('input', {
          id: 'signin-mfa', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 8, value: signForm.mfa, disabled: v.busy, 'data-autofocus': true,
          'aria-invalid': v.error === 'mfaInvalid' ? 'true' : undefined, 'aria-describedby': 'signin-mfa-error',
          oninput: (e: Event) => { signForm.mfa = (e.target as HTMLInputElement).value },
        }),
        why ? h('div', { id: 'signin-mfa-error' }, why) : null,
        h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary', 'data-testid': 'signin-verify-mfa', disabled: v.busy }, tr('signin.verify')), back()),
      ),
    )
  }
  if (v.step === 'code') {
    return card(
      'create-signin-view',
      tr('signin.codeTitle'),
      h('p', { class: 'sub' }, tr('signin.codeBody', { email: v.email ?? '' })),
      h(
        'form',
        { onsubmit: (e: Event) => { e.preventDefault(); ui.create.verify(signForm.code) } },
        h('label', { for: 'signin-code', class: 'field-label' }, tr('signin.codeLabel')),
        h('input', {
          id: 'signin-code', type: 'text', inputmode: 'text', autocapitalize: 'characters', spellcheck: 'false', autocomplete: 'one-time-code', maxlength: 12, value: signForm.code, disabled: v.busy,
          'aria-invalid': v.error === 'codeInvalid' || v.error === 'codeExpired' ? 'true' : undefined, 'aria-describedby': 'signin-code-error',
          oninput: (e: Event) => { signForm.code = (e.target as HTMLInputElement).value },
        }),
        why ? h('div', { id: 'signin-code-error' }, why) : null,
        // no authenticator yet: it is set up in the browser sign-in (/app/connect)
        v.error === 'mfaSetup' ? h('button', { type: 'button', class: 'primary', 'data-testid': 'signin-mfa-browser', onclick: () => ui.create.google() }, tr('signin.mfaBrowser')) : null,
        h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'primary', 'data-testid': 'signin-verify', disabled: v.busy }, tr('signin.verify')), back()),
      ),
      h(
        'div',
        { class: 'help-links' },
        h('button', { type: 'button', class: 'ghost', 'data-testid': 'signin-send-again', disabled: v.busy, onclick: () => { signForm.code = ''; ui.create.sendCode(v.email ?? signForm.email) } }, tr('signin.sendAgain')),
        h('button', { type: 'button', class: 'ghost', 'data-testid': 'signin-other-email', onclick: () => { signForm.code = ''; ui.create.otherEmail() } }, tr('signin.otherEmail')),
      ),
    )
  }
  if (v.email && !signForm.email) signForm.email = v.email
  return card(
    'create-signin-view',
    title,
    v.again ? h('p', { class: 'sub' }, tr('signin.againBody', { team: v.again })) : null,
    h('div', { class: 'choices' }, h('button', { type: 'button', class: 'choice google', 'data-autofocus': true, 'data-testid': 'signin-google', disabled: v.busy, onclick: () => ui.create.google() }, googleMark(), h('span', { class: 'choice-title' }, tr('signin.google')))),
    h('p', { class: 'or', 'aria-hidden': 'true' }, tr('signin.or')),
    h(
      'form',
      { onsubmit: (e: Event) => { e.preventDefault(); signForm.code = ''; ui.create.sendCode(signForm.email) } },
      h('label', { for: 'signin-email', class: 'field-label' }, tr('signin.emailLabel')),
      h(
        'div',
        { class: 'field' },
        h('input', {
          id: 'signin-email', type: 'email', autocomplete: 'email', spellcheck: 'false', placeholder: tr('signin.emailPlaceholder'), value: signForm.email, disabled: v.busy,
          'aria-invalid': v.error === 'emailInvalid' ? 'true' : undefined,
          oninput: (e: Event) => { signForm.email = (e.target as HTMLInputElement).value },
        }),
        h('button', { type: 'submit', class: 'primary', 'data-testid': 'signin-send', disabled: v.busy }, v.busy ? tr('signin.sending') : tr('signin.sendCode')),
      ),
      why,
    ),
    agreeLine(),
    h('div', { class: 'actions' }, back()),
  )
}

/** S3: one field, the address small under it ("acme.trina.app · Change"), the Free plan's rules, one agree box. The
 * form is a stack of groups (ui.css `.create .stack`): one even step between them, so an optional question is one more
 * group above the agree box. */
function nameTeam(v: Extract<CreateView, { screen: 'name' }>, ctx: Ctx) {
  // back from a failed setup over its address (slug_conflict): the name the person typed, to keep
  if (v.name && (!form.name || v.nameLocked)) form.name = v.name
  const slugOk = () => teamSlugOk(slugNow())
  const ready = () => form.name.trim() !== '' && form.agreed && slugOk() && !v.busy
  const submit = h('button', { type: 'submit', class: 'primary', 'data-testid': 'create-submit', disabled: !ready() }, v.busy ? tr('create.creating') : tr('create.submit'))
  const host = h('span', { id: 'team-host', 'data-testid': 'team-host' }, teamHost(slugNow()))
  const refresh = () => {
    host.textContent = teamHost(slugNow())
    ;(submit as HTMLButtonElement).disabled = !ready()
  }
  const nameInput = h('input', {
    id: 'team-name', type: 'text', autocomplete: 'organization', spellcheck: 'false', maxlength: 60, placeholder: tr('create.namePlaceholder'), value: form.name, disabled: v.busy || v.nameLocked === true,
    oninput: (e: Event) => { form.name = (e.target as HTMLInputElement).value; refresh() },
  })
  const slugLine = form.editing
    ? h(
        'div',
        { class: 'slug-edit' },
        h('label', { for: 'team-slug', class: 'sr-only' }, tr('create.address')),
        h('input', {
          id: 'team-slug', type: 'text', spellcheck: 'false', autocapitalize: 'off', maxlength: 40, value: slugNow(), disabled: v.busy,
          'aria-invalid': v.slugError || !slugOk() ? 'true' : undefined, 'aria-describedby': 'slug-error',
          oninput: (e: Event) => {
            form.slug = (e.target as HTMLInputElement).value.trim().toLowerCase()
            refresh()
          },
        }),
        h('span', { class: 'slug-domain' }, `.${teamHost('x').slice(2)}`),
      )
    : h(
        'p',
        { class: 'slug-line' },
        host,
        ' · ',
        h('button', { type: 'button', class: 'inline', 'data-testid': 'slug-change', onclick: () => { form.editing = true; form.slug = slugNow(); ctx.rerender(); document.getElementById('team-slug')?.focus() } }, tr('create.change')),
      )
  const plan = h('ul', { class: 'plan', 'aria-label': tr('create.planTitle'), 'data-testid': 'free-plan' }, ...freePlanLines(v.plan).map((l) => h('li', {}, tr(l.key, l.n ? { n: l.n } : {}))))
  return card(
    'create-name',
    tr('create.nameTitle'),
    h('p', { class: 'sub' }, tr('create.signedInAs', { email: v.email })),
    h(
      'form',
      {
        class: 'stack',
        onsubmit: (e: Event) => {
          e.preventDefault()
          if (ready()) ui.create.submit(form.name, slugNow(), form.agreedAt, heardAnswer())
        },
      },
      h(
        'div',
        { class: 'group', 'data-group': 'name' },
        h('label', { for: 'team-name', class: 'field-label' }, tr('create.nameLabel')),
        nameInput,
        slugLine,
        h('p', { id: 'slug-error', class: 'error', role: 'alert', 'data-testid': 'slug-error' }, v.slugError ? tr('create.slugError') : ''),
      ),
      h('div', { class: 'group', 'data-group': 'plan' }, h('p', { class: 'plan-title' }, tr('create.planTitle')), plan),
      // the optional question, its own group above the agree box; never part of ready()
      v.nameLocked ? null : heardGroup(v, ctx),
      h(
        'div',
        { class: 'group', 'data-group': 'consent' },
        h(
          'label',
          { class: 'agree' },
          h('input', {
            type: 'checkbox', id: 'agree', 'data-testid': 'agree', checked: form.agreed, disabled: v.busy,
            onchange: (e: Event) => { form.agreed = (e.target as HTMLInputElement).checked; form.agreedAt = Date.now(); refresh() },
          }),
          h('span', {}, tr('create.agree')),
        ),
        h(
          'div',
          { class: 'legal' },
          h('button', { type: 'button', class: 'inline', 'data-testid': 'terms', onclick: () => ui.welcome.openLink('terms') }, tr('create.terms'), h('span', { class: 'out', 'aria-hidden': 'true' }, ' ↗')),
          h('button', { type: 'button', class: 'inline', 'data-testid': 'privacy', onclick: () => ui.welcome.openLink('privacy') }, tr('create.privacy'), h('span', { class: 'out', 'aria-hidden': 'true' }, ' ↗')),
        ),
      ),
      h('div', { class: 'actions' }, submit, back()),
    ),
  )
}

const HEARD_TEXT: Record<HeardFromAnswer, UiKey> = {
  search: 'heard.search', friend: 'heard.friend', social: 'heard.social', youtube: 'heard.youtube', blog: 'heard.blog', community: 'heard.community', other: 'heard.other',
}

/** what Create team sends: the picked chip (and the Other words), null when nothing is picked */
function heardAnswer(): { answer: HeardFromAnswer; other?: string } | null {
  if (!form.heard) return null
  const other = form.heard === 'other' ? form.heardOther.trim() : ''
  return other ? { answer: form.heard, other } : { answer: form.heard }
}

/**
 * "How did you hear about <app>? (optional)": one chip at a time (the console's sign-up asks the same, trina-cloud
 * #259); pressing the picked chip again clears it. Other opens a field of up to 100 characters. Optional: it never
 * holds Create team back.
 */
function heardGroup(v: Extract<CreateView, { screen: 'name' }>, ctx: Ctx) {
  return h(
    'div',
    { class: 'group', 'data-group': 'heard', role: 'group', 'aria-labelledby': 'heard-label', 'data-testid': 'heard-from' },
    h('p', { id: 'heard-label', class: 'field-label' }, tr('heard.label')),
    h(
      'div',
      { class: 'chips' },
      ...HEARD_FROM_ANSWERS.map((a) =>
        h(
          'button',
          {
            type: 'button', class: 'chip', id: `heard-${a}`, 'data-testid': `heard-${a}`, 'aria-pressed': form.heard === a ? 'true' : 'false', disabled: v.busy,
            onclick: () => {
              form.heard = form.heard === a ? null : a
              ctx.rerender()
              if (form.heard === 'other') document.getElementById('heard-other-text')?.focus()
            },
          },
          tr(HEARD_TEXT[a]),
        ),
      ),
    ),
    form.heard === 'other'
      ? h('input', {
          id: 'heard-other-text', type: 'text', class: 'heard-other', 'data-testid': 'heard-other-text', maxlength: HEARD_FROM_OTHER_MAX, spellcheck: 'false', value: form.heardOther, disabled: v.busy,
          placeholder: tr('heard.otherPlaceholder'), 'aria-label': tr('heard.otherPlaceholder'),
          oninput: (e: Event) => { form.heardOther = (e.target as HTMLInputElement).value },
        })
      : null,
  )
}

/** S4: "Setting up {team}… about a minute or two. You can close the app." and its 3 steps */
function starting(v: Extract<CreateView, { screen: 'starting' }>, ctx: Ctx) {
  const steps = startSteps(v.step)
  return card(
    'create-starting',
    tr('starting.title', { team: v.team }),
    h('p', { class: 'sub' }, tr('starting.body')),
    h(
      'ol',
      { class: 'start-steps', 'data-testid': 'start-steps' },
      ...(['starting.step1', 'starting.step2', 'starting.step3'] as const).map((k, i) =>
        h('li', { class: steps[i], 'data-state': steps[i], 'aria-current': steps[i] === 'now' ? 'step' : undefined }, steps[i] === 'now' ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : h('span', { class: 'dot', 'aria-hidden': 'true' }), tr(k)),
      ),
    ),
    v.waitingCapacity ? h('p', { class: 'note', role: 'status' }, tr('starting.waiting')) : null,
    // the wait goes on with the app closed; with other teams on this computer, Back leaves it for now
    ctx.teams ? h('div', { class: 'help-links' }, h('button', { type: 'button', class: 'ghost', 'data-testid': 'create-back', onclick: () => ui.create.cancel() }, tr('nav.back'))) : null,
  )
}

const NOTICE_TEXT: Record<Extract<CreateView, { screen: 'notice' }>['notice'], UiKey> = {
  hasTeam: 'notice.hasTeam', freeUsed: 'notice.freeUsed', comeback: 'notice.comeback', paused: 'notice.paused', awakeLimit: 'notice.awakeLimit',
  onHold: 'notice.onHold', capacityFull: 'notice.capacityFull', waitlist: 'notice.waitlist', waitlistDone: 'notice.waitlistDone',
  networkLimit: 'notice.networkLimit', emailUnverified: 'notice.emailUnverified', noFreeRegion: 'notice.noFreeRegion',
  provisionFailed: 'notice.provisionFailed', noFree: 'notice.noFree', noTeam: 'notice.noTeam', offline: 'notice.offline', failed: 'notice.failed',
  claimLimit: 'notice.claimLimit',
}
const ACTION_TEXT: Record<NonNullable<Extract<CreateView, { screen: 'notice' }>['action']>, UiKey> = {
  open: 'notice.open', plans: 'notice.plans', console: 'notice.console', resume: 'notice.resume', waitlist: 'notice.waitlistJoin', retry: 'notice.retry', again: 'notice.again',
}

/** A state line: its words, its one button (a link out for plans and the console), Back */
function notice(v: Extract<CreateView, { screen: 'notice' }>) {
  const a = v.action
  const press = () => {
    if (a === 'plans') ui.welcome.openLink('contact')
    else if (a === 'console') ui.welcome.openLink('console')
    else if (a) ui.create.act(a)
  }
  const out = a === 'plans' || a === 'console'
  return card(
    'create-notice',
    tr(NOTICE_TEXT[v.notice], { team: v.team ?? '', email: v.email ?? '' }),
    v.notice === 'waitlist' && v.email ? h('p', { class: 'sub' }, tr('create.signedInAs', { email: v.email })) : null,
    h(
      'div',
      { class: 'actions', 'data-notice': v.notice },
      a ? h('button', { type: 'button', class: 'primary', 'data-autofocus': true, 'data-testid': 'notice-action', 'data-action': a, disabled: v.busy, onclick: press }, tr(ACTION_TEXT[a]), out ? h('span', { class: 'out', 'aria-hidden': 'true' }, ' ↗') : null) : null,
      back(!a),
    ),
  )
}
