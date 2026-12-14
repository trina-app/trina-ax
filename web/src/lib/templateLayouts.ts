// The words the template picker (components/chat/TemplatePicker.tsx) has for layout names: every built-in template's
// (tests/unit/template-picker-layout-words.test.ts checks S1, S2, S3, B1 and B2). A name without one is left out of a
// card, never shown as its key (QA 12-14: "big-number"). Each has `templatePicker.layout.<name>` in every language.
export const LAYOUT_WORDS: ReadonlySet<string> = new Set([
  'cover', 'agenda', 'section', 'bullets', 'two-column', 'chart', 'table', 'closing', 'update', 'status', 'timeline', 'kpi', 'list', 'trend', 'breakdown',
  'big-number', 'comparison', 'burndown', 'tasks', 'milestones',
])
