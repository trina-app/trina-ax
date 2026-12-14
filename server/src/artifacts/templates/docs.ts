// D2 제안서, D3 회의록 and D4 SOP / 업무 매뉴얼, the built-in document templates after D1 (artifacts PR 12;
// docs/design/artifacts.md §3.3, §11; decision docs/decisions/20261210-artifacts-templates-rest.md). They are drawn by
// D1's one plan and its three outputs (d1.ts planDoc → the static preview, d1-typst.ts → the typst PDF, d1-docx.ts →
// the Word file), each with a style of its own and the blocks it takes:
//   D2 제안서   a sheet with a band in the cover colour; contents; facts, a schedule (table or timeline), a budget whose
//               total row the server adds up, terms (bullets) and a signature row (the last two needed)
//   D3 회의록   no cover sheet and no contents: the first page starts with the title and the meeting's facts (date,
//               place, attendees); agenda, discussion per item, numbered decisions and action items with status chips
//   D4 SOP      a document-control sheet (document number, current version, effective date, author); contents;
//               purpose and scope, numbered steps with notes and warnings, a RACI matrix and the revision history
// What does not fit is a problem with its exact path, as in D1.
import type { ArtifactTemplate, DocBlockType, DocxWriter, PrintRenderer } from '../model'
import { BASE_BLOCKS } from '../model'
import { docRenderers, type DocStyle } from './d1'

const blocks = (...extra: DocBlockType[]): readonly DocBlockType[] => [...BASE_BLOCKS, ...extra]

export const D2_STYLE: DocStyle = { cover: 'proposal', toc: true, noun: 'a proposal holds', many: 'proposals' }
export const D3_STYLE: DocStyle = { cover: 'memo', toc: false, noun: 'meeting notes hold', many: 'meetings' }
export const D4_STYLE: DocStyle = { cover: 'sop', toc: true, noun: 'a manual holds', many: 'manuals' }

const d2 = docRenderers(D2_STYLE)
const d3 = docRenderers(D3_STYLE)
const d4 = docRenderers(D4_STYLE)
export const D2_PRINT = d2.print, D2_WORD = d2.word
export const D3_PRINT = d3.print, D3_WORD = d3.word
export const D4_PRINT = d4.print, D4_WORD = d4.word

export const D2: ArtifactTemplate = {
  id: 'D2', version: 1, kind: 'document',
  name: { ko: '제안서', en: 'Proposal', ja: '提案書', zh: '提案书', es: 'Propuesta', id: 'Proposal' },
  use: 'a proposal on A4 pages: a cover from meta (title ≤ 3 lines, date, author = who proposes, docNo), contents from the level 1 and 2 headings. Usual order: 1 summary (para, facts: client, period, contact), 2 scope (bullets or a table), 3 schedule (a timeline, or a table), 4 budget (a budget block: amounts as numbers, the server adds the total row; unit like "원, 부가세 별도"), 5 terms (bullets), then a signature row. Put *stars* around a key phrase to set it in the brand colour.',
  layouts: {},
  blocks: { allow: blocks('facts', 'timeline', 'budget'), require: ['budget', 'signature'] },
  print: D2_PRINT as unknown as PrintRenderer,
  word: D2_WORD as unknown as DocxWriter,
}

export const D3: ArtifactTemplate = {
  id: 'D3', version: 1, kind: 'document',
  name: { ko: '회의록', en: 'Meeting notes', ja: '議事録', zh: '会议纪要', es: 'Acta de reunión', id: 'Notulen rapat' },
  use: 'meeting notes on A4, no cover: meta (title = the meeting, date, author = who took the notes, docNo?), then first a facts block (일시 / 장소 / 참석자 / 불참, as label and value), then the agenda (a level 1 heading and bullets), the discussion (a level 1 heading, a level 2 heading per agenda item with paragraphs), decisions (a decisions block) and action items (an actions block: task, owner, due, status todo|doing|done|late).',
  layouts: {},
  blocks: { allow: blocks('facts', 'decisions', 'actions'), require: ['facts', 'actions'], first: 'facts' },
  print: D3_PRINT as unknown as PrintRenderer,
  word: D3_WORD as unknown as DocxWriter,
}

export const D4: ArtifactTemplate = {
  id: 'D4', version: 1, kind: 'document',
  name: { ko: 'SOP·업무 매뉴얼', en: 'SOP / work manual', ja: '標準作業手順書', zh: '标准作业程序', es: 'Procedimiento operativo', id: 'SOP / manual kerja' },
  use: 'a standard operating procedure or work manual on A4: a document-control cover from meta (title, date = effective date, author, docNo) and the newest revision, contents. Usual order: 1 purpose (para), 2 scope (para or bullets, a facts block for owner and systems), 3 procedure (steps: one action a step, a note for a tip, a warn for a safety or compliance caution; headings between phases), 4 responsibilities (a raci block: roles as columns, exactly one A a task), 5 revision history (a revisions block, oldest first).',
  layouts: {},
  blocks: { allow: blocks('facts', 'steps', 'raci', 'revisions'), require: ['steps', 'revisions'] },
  print: D4_PRINT as unknown as PrintRenderer,
  word: D4_WORD as unknown as DocxWriter,
}
