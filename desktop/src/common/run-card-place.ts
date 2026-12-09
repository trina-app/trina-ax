// Where the run card and the folder panel go over the team page (docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md
// "Plan review" B2). The page says where its composer and its folder chip are, but the page may lie: from the composer
// only its left edge and width are taken (clamped into the column, at least CARD_MIN_WIDTH wide) and its top only within
// a narrow band above the bottom; the card is always whole inside the column, pinned near its bottom. A wrong box can
// only put the card somewhere else in that band, never off screen, over the window's edges or under another view.
// Unit-tested in tests/unit/e-run-card-place.test.ts.

export interface Box { x: number; y: number; width: number; height: number }

export const CARD_MIN_WIDTH = 360
export const CARD_MAX_WIDTH = 760
/** how far above the column's bottom the card's bottom may sit (the composer and the line under it) */
export const CARD_LIFT = { min: 72, max: 300, none: 150 }
export const PANEL_WIDTH = 380

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))
const whole = (r: Box) => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) })

/** The card's rectangle in the window (column: the team page's place in the window; composer: the page's box in window
 * pixels, or null; want: the height the card's own page asked for). */
export function cardRect(column: Box, composer: Box | null, want: number): Box {
  const room = Math.max(0, column.width - 16)
  let width: number
  let x: number
  const ok = composer && [composer.x, composer.y, composer.width, composer.height].every(Number.isFinite)
  if (ok) {
    width = clamp(composer!.width, Math.min(CARD_MIN_WIDTH, room), Math.min(CARD_MAX_WIDTH, room))
    x = clamp(composer!.x, 8, column.width - 8 - width)
  } else {
    width = Math.min(720, room)
    x = (column.width - width) / 2
  }
  // the composer's top, as far above the bottom as the band lets it be
  const lift = ok ? clamp(column.height - composer!.y, CARD_LIFT.min, CARD_LIFT.max) : CARD_LIFT.none
  const maxH = Math.max(0, column.height - lift - 16)
  const height = clamp(want || 120, Math.min(80, maxH), Math.min(560, maxH))
  return whole({ x: column.x + x, y: column.y + column.height - lift - height - 8, width, height })
}

/** The card's new height for its own content (review L1): its left edge, width and bottom stay where they are; only
 * the height follows, within the column. */
export function cardResized(rect: Box, column: Box, want: number): Box {
  const bottom = rect.y + rect.height
  const maxH = Math.max(0, bottom - column.y - 8)
  const height = clamp(want || 120, Math.min(80, maxH), Math.min(560, maxH))
  return whole({ x: rect.x, y: bottom - height, width: rect.width, height })
}

/** The folder panel's rectangle: under the chip (its box in window pixels), or near the column's top right when it came
 * from the app menu (null). Whole inside the column. */
export function panelRect(column: Box, chip: Box | null, want: number): Box {
  const width = Math.min(PANEL_WIDTH, Math.max(0, column.width - 16))
  const ok = chip && [chip.x, chip.y, chip.width, chip.height].every(Number.isFinite)
  const x = ok ? clamp(chip!.x, 8, column.width - 8 - width) : column.width - 8 - width
  const y = ok ? clamp(chip!.y + chip!.height + 6, 8, column.height - 200) : 56
  const height = clamp(want || 240, Math.min(120, column.height - y - 8), column.height - y - 8)
  return whole({ x: column.x + x, y: column.y + y, width, height })
}

/** Auto mode's sheet opened by the composer's pill (docs/decisions/20261206-terminal-auto-mode.md): beside the pill
 * (its box in window pixels), above it when the sheet fits there, else below it, else on the side with more room,
 * capped to it; its left edge in line with the pill's. Whole inside the column. (Local Claude Code QA 12-08: placed
 * like a run card, in the band above the column's bottom, the sheet floated far from the pill on Home, whose box is
 * high on a tall window.) */
export function anchoredRect(column: Box, pill: Box, want: number): Box {
  const width = Math.min(PANEL_WIDTH, Math.max(0, column.width - 16))
  const ok = [pill.x, pill.y, pill.width, pill.height].every(Number.isFinite)
  if (!ok) return panelRect(column, null, want)
  const x = clamp(pill.x, 8, column.width - 8 - width)
  const gap = 6
  const top = clamp(pill.y, 0, column.height), bottom = clamp(pill.y + pill.height, 0, column.height)
  const above = Math.max(0, top - gap - 8), below = Math.max(0, column.height - 8 - bottom - gap)
  const need = Math.min(560, want || 200)
  const up = need <= above || (need > below && above >= below)
  const height = Math.max(0, Math.min(need, up ? above : below))
  const y = up ? top - gap - height : bottom + gap
  return whole({ x: column.x + x, y: column.y + y, width, height })
}

/** The folder panel floats at the top right of the chat (docs/decisions/20261209-folder-panel-floating.md), as T3 Code's
 * thread details card (MIT, see NOTICE; apps/web/src/components/chat/threadDetailsCardLayout.ts): 280 px wide
 * (--thread-details-panel-width 17.5rem), 12 px from the right edge and below the chat's header, as tall as its content
 * and capped by the room it has. It covers the page; the page keeps its whole column. */
export const FLOAT_PANEL_WIDTH = 280
export const FLOAT_PANEL_GAP = 12
/** below this column width it is T3 Code's popover rather than its inline card: it closes when the keyboard leaves it
 * (T3's inline card needs 280 + 12 + 32 + 48 + 640 = 1012 px of canvas; our column's 980 kept from the side panel) */
export const FLOAT_PANEL_INLINE_MIN = 980
/** a card shorter than this is never made (T3 Code's 160 px floor) */
const FLOAT_PANEL_MIN_HEIGHT = 160
/** the chat header's bottom when no chip box is known (the app menu's panel for every chat) */
const FLOAT_PANEL_TOP = 56

/** The floating panel's rectangle in the window. column: the team page's place; chip: the folder chip's box in the page's
 * view (window pixels) (the page may lie: only its bottom within the column's top band is taken), or null; composer: the composer's
 * box in the page's view, or null (its top only within the band above the bottom, as the run card's); want: the height
 * the panel's page asked for (0: not yet). */
export function floatPanelRect(column: Box, chip: Box | null, composer: Box | null, want: number): { rect: Box; inline: boolean; room: number } {
  const gap = FLOAT_PANEL_GAP
  const width = Math.max(0, Math.min(FLOAT_PANEL_WIDTH, column.width - gap * 2))
  const x = column.width - gap - width
  const chipOk = chip && [chip.x, chip.y, chip.width, chip.height].every(Number.isFinite) && chip.height > 0
  // under the chat's header: the chip's bottom, then T3's 12 px gap
  const head = chipOk ? clamp(chip!.y + chip!.height, 0, 160) : FLOAT_PANEL_TOP
  const y = head + gap
  // the composer and Send stay clear when the card would reach over them (T3 keeps clear of its preview frame the same way)
  let bottom = column.height - gap
  const compOk = composer && [composer.x, composer.y, composer.width, composer.height].every(Number.isFinite)
  if (compOk) {
    const cx = composer!.x
    if (cx < x + width + gap && cx + composer!.width > x - gap) {
      const lift = clamp(column.height - composer!.y, CARD_LIFT.min, CARD_LIFT.max)
      bottom = Math.min(bottom, column.height - lift - gap)
    }
  } else {
    // no composer box known (not said yet, or the app menu's panel): the band a composer would take stays clear
    bottom = Math.min(bottom, column.height - CARD_LIFT.none - gap)
  }
  const room = Math.max(0, bottom - y)
  const maxH = Math.max(Math.min(FLOAT_PANEL_MIN_HEIGHT, column.height - y - gap), room)
  const height = clamp(want || 240, Math.min(FLOAT_PANEL_MIN_HEIGHT, maxH), maxH)
  // room: the tallest the card can be here (its page shows fewer rows when its whole content is taller: T3's density)
  return { rect: whole({ x: column.x + x, y: column.y + y, width, height: Math.max(0, height) }), inline: column.width >= FLOAT_PANEL_INLINE_MIN, room: Math.floor(Math.max(0, maxH)) }
}
