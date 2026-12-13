// Team skills: reusable workflows saved as Markdown files under skills/ (server/src/chat/skills.ts). Owner: B
// (server/src/routes/memories.ts registers it with the other per-person chat lists).
//
// Who changes skills/ (docs/DECISIONS.md "팀 스킬 관리"): the people with WRITE on skills/ or one of its subfolders =
// "skill managers" (owner and admins always; others through Admin > 멤버 / 그룹 "팀 스킬 관리", which is a folder
// rule, not a permission system of its own). Everyone else can suggest a skill ("스킬로 제안"): it waits on the server,
// not in skills/, until a manager of the target folder registers it (등록) or turns it down (거절).
// Group skills (docs/DECISIONS.md "Group skills"): groups/<folder>/skills/ of each group the person belongs to; its
// managers are the group's members who may write that folder (every member by default).
// Project skills (docs/DECISIONS.md "Project skills"): <project folder>/skills/<name>/SKILL.md of a live team project,
// used only in that project's chats; whoever may write that folder changes them. A project only adds names.
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { IsoTime, Locale, RelPath, page, PageQuery } from './common'
import { endpoint } from './endpoint'
import { UserRef } from './entities'
import { PackExample, PackSkillSource } from './onboarding-packs'
import { SkillInput } from './skill-inputs'
import { ShareApp, ShareExcludedReason, ShareSkillIn, SKILL_SHARE_LIMITS, SkillGroupRef } from './skill-shares'

export const SkillInfo = z.object({
  /** Entry point: legacy skills/주간-보고서.md or standard skills/weekly-report/SKILL.md. */
  path: z.string(),
  // Display metadata also accepts standard 64-character names and 1024-character descriptions.
  // The legacy suggestion form below keeps its existing limits; this response never truncates a manifest.
  name: z.string(),
  description: z.string(),
  /** true for a personal skill of the caller (users/<caller>/skills/...): only the caller can see or use it */
  personal: z.boolean().optional(),
  /** a skill of one of the caller's groups (groups/<folder>/skills/...): only that group's members see and use it. The
   * group by its current name (a rename shows at once; its folder keeps the name it was made with). */
  group: SkillGroupRef.optional(),
  /** owner and admins only, with `?groups=1`: a skill of a group the caller is not in (`group` names it). It does not run
   * for the caller, who lists it to manage it (move, edit, delete) */
  notMember: z.boolean().optional(),
  /** a skill of a project (<project folder>/skills/<name>/SKILL.md): only that project's chats use it. In the "/" menu
   * of that project's chat (?projectId=) and on the Skills page's project sections (?projects=1) */
  project: SkillGroupRef.optional(),
  /** the short form the skill runs from (its header's metadata `inputs`, ./skill-inputs.ts); absent: a plain skill */
  inputs: z.array(SkillInput).optional(),
  /** the name people read ("광고 문구"): a SKILL.md's metadata `title`, one line of at most SKILL_TITLE_MAX characters.
   * Absent: people read `name`. Commands still run by name ("/ad-copy"): show it through skillTitle(). */
  title: z.string().optional(),
  /** a request people can send as it is ("내 할 일 정리해 줘"): the header's metadata `example`, one line of at most
   * SKILL_EXAMPLE_MAX characters. Absent: skillExample() takes the first quoted request of the description */
  example: z.string().optional(),
  /** a member suggested it and an owner or admin approved it (docs/DECISIONS.md "MC"): the member's name while their
   * account is there ("민준 님이 제안"); the approver's save made the file, so this is never read from the file's text */
  suggestedBy: z.string().optional(),
  /** only in GET /api/skills?shadowed=1, for the Team skills page: a skill of the same name that is not in the caller's
   * list because another one runs instead (personal > group > team). Which one runs is unchanged; the page keeps this
   * one in its own section with a note, so it does not look deleted. Never in the "/" menu or the AI's list. */
  shadowedBy: z.object({ tier: z.enum(['personal', 'group', 'team']), group: SkillGroupRef.optional() }).optional(),
  /** a skill in the list that runs instead of a team skill ("team"), a group's ("group") or a project's ("project") of
   * the same name: the "/" menu's small hint "팀 스킬 대신" */
  replaces: z.enum(['team', 'group', 'project']).optional(),
  /** only in GET /api/skills?shadowed=1 (the Team skills page), for a shared skill: the caller saves a change at once
   * (Edit) rather than proposing it (Suggest edit). The same rule as the editor, the save, the review queue and the AI
   * (server skills/versions.ts mayChangeSkill). Absent from older servers */
  mayChange: z.boolean().optional(),
})
export type SkillInfo = z.infer<typeof SkillInfo>
/** The longest metadata `example` (characters); a longer one is ignored. */
export const SKILL_EXAMPLE_MAX = 200
/** Control and text-direction characters: not in a line people read or send (a skill's title, its example request).
 * The server reads metadata `example` with the same class (server/src/chat/skills.ts readSkillExample). */
const HIDDEN_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/
/**
 * The request a skill's form starts with when the skill has no fields of its own (docs/DECISIONS.md "W5": a member who
 * lands on the skill sees what it does by what they can send): its metadata `example`, else the first request its
 * description quotes ("…처럼 물을 때 써요": "내 할 일 정리해 줘"), else null (the box starts empty). One line, without
 * control or text-direction characters: the description is the skill author's text, and a right-to-left override in
 * the quote would show the member a request other than the one 실행 sends (the example is checked again too, though
 * the server already leaves such a one out).
 */
export function skillExample(s: { description: string; example?: string | null }): string | null {
  const own = s.example?.trim()
  if (own && !HIDDEN_CHARS.test(own) && [...own].length <= SKILL_EXAMPLE_MAX) return own
  const m = /["“「『]([^"”」』\r\n]{2,120})["”」』]/.exec(s.description)
  const quoted = m?.[1]!.trim()
  return quoted && !HIDDEN_CHARS.test(quoted) ? quoted : null
}
/** A SKILL.md folder's name (and its header's `name`), at most this many characters (code points). */
export const SKILL_NAME_MAX = 64
/** What a SKILL.md folder's name may be: words of lowercase letters in any script (a letter of a script without case,
 * such as Hangul, counts; a capital never does), with their combining marks, and digits, joined by single hyphens
 * (docs/decisions/20261116-skill-names-unicode.md; the Agent Skills reference validator accepts the same). No space,
 * dot, slash or other sign. isSkillName adds the length and the Unicode form. */
export const SKILL_NAME_RE = /^[\p{Ll}\p{Lm}\p{Lo}\p{Nd}][\p{Ll}\p{Lm}\p{Lo}\p{Nd}\p{M}]*(?:-[\p{Ll}\p{Lm}\p{Lo}\p{Nd}][\p{Ll}\p{Lm}\p{Lo}\p{Nd}\p{M}]*)*$/u
/** A SKILL.md folder's name as the skill loader takes it (server/src/chat/skills.ts checkSkill), and every new name a
 * skill folder gets (a renamed or moved copy, a rename, a share, a suggestion, the Skills page's field): SKILL_NAME_RE,
 * at most SKILL_NAME_MAX characters, in NFC and the same in NFKC (no full-width or other compatibility forms: "ａ" is not
 * "a"). A name typed in another form is normalized with .normalize('NFC') first. */
export const isSkillName = (n: string) => n === n.normalize('NFC') && n === n.normalize('NFKC') && [...n].length <= SKILL_NAME_MAX
  && new TextEncoder().encode(n).length <= SKILL_NAME_BYTES_MAX && SKILL_NAME_RE.test(n) && !/\p{Default_Ignorable_Code_Point}/u.test(n) && !lookAlikeLatin(n)
/** At most this many UTF-8 bytes (64 letters outside the BMP would be 256, more than a folder name may be). */
export const SKILL_NAME_BYTES_MAX = 200
/** A name that could pass for another Latin one: Latin letters mixed with Cyrillic or Greek ones ("quоte" with a
 * Cyrillic о), or Latin letters beyond a–z once accents are taken off ("quıte", "aǀb"). Names in one other script
 * ("отчёт"), or Latin with Hangul, kana or CJK ("acme-견적"), pass; skillNameSkeleton catches a whole-word look-alike. */
function lookAlikeLatin(n: string): boolean {
  if (!/\p{Script=Latin}/u.test(n)) return false
  if (/[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(n)) return true
  return /[^a-z]/.test(n.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{Script=Latin}]/gu, ''))
}
/** Cyrillic and Greek letters that look like Latin ones (a short UTS #39-style fold, lowercase only). */
const CONFUSABLE: Record<string, string> = { а: 'a', в: 'b', е: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ј: 'j', ѕ: 's', ԁ: 'd', һ: 'h', ԛ: 'q', ԝ: 'w', ӏ: 'l', α: 'a', β: 'b', ε: 'e', ι: 'i', κ: 'k', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', ı: 'i', ǀ: 'l' }
/** A name's look-alike key: NFKD, accents off, lowercase, Cyrillic and Greek look-alikes as Latin. Two skill names with
 * the same skeleton count as the same name where a name must be new (a project skill only adds names). */
export const skillNameSkeleton = (n: string) => [...n.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()].map((c) => CONFUSABLE[c] ?? c).join('')

/** The longest metadata `title` a skill may have (characters); a longer one is ignored and the name shows. */
export const SKILL_TITLE_MAX = 60
/** A SKILL.md's metadata `title` as people read it, or null when it is not one: empty, more than one line, longer
 * than SKILL_TITLE_MAX, or holding control or text-direction characters (it reaches the join page and the copied
 * invite message). The skill still loads; its name shows instead. */
export function readSkillTitle(raw: string | undefined): string | null {
  const v = raw?.trim()
  return v && !HIDDEN_CHARS.test(v) && [...v].length <= SKILL_TITLE_MAX ? v : null
}
/** What a person reads as a skill's name: its title, else its name. Every screen, message and notice that names a
 * skill to a person uses this; a command the person types or sends stays "/<name>". */
export const skillTitle = (s: { name: string; title?: string | null }): string => s.title?.trim() || s.name
/** A skill's name in a sentence that names it to people who did not pick it (the invite message, the join page, the
 * goal card; docs/DECISIONS.md "W5"): its title, else its folder name as words ("quote-maker" → "quote maker":
 * hyphens and underscores become spaces), never the raw folder name. A title that only repeats the name (what a
 * server's skillTitle() sends without a metadata title) counts as none. */
export function skillLabel(s: { name: string; title?: string | null }): string {
  const title = s.title?.trim()
  if (title && title !== s.name) return title
  return s.name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim() || s.name
}
/** A skill's description without a lead that only repeats its title: the packs write "회사 소개서 — 회사 소개 자료나
 * …" so the AI and older screens read the plain name; next to the title the rest is enough. The rest starts as a
 * sentence: "Ad copy — takes what to promote …" reads "Takes what to promote …". */
export function skillSummary(s: { name: string; title?: string | null; description: string }): string {
  const title = s.title?.trim()
  if (!title) return s.description
  const m = /^\s*(.+?)\s+[—–-]\s+/.exec(s.description)
  if (!m || m[1]!.trim().normalize('NFC').toLowerCase() !== title.normalize('NFC').toLowerCase()) return s.description
  const rest = s.description.slice(m[0].length)
  return /^[a-z]/.test(rest) ? rest[0]!.toUpperCase() + rest.slice(1) : rest
}
export const PopularSkills = z.object({
  items: z.array(SkillInfo.extend({ uses: z.number().int().positive(), users: z.number().int().positive() })).max(10),
  days: z.literal(30),
})
export type PopularSkills = z.infer<typeof PopularSkills>

/** A skill as Home's "팀에 준비된 것" shows it (docs/DECISIONS.md "W6.3 — What a new member sees first"). */
export const PreparedSkill = z.object({
  path: z.string(),
  /** what "/<name>" runs */
  name: z.string(),
  /** the name people read (skillTitle) */
  title: z.string(),
  /** one line in the caller's language: a kept skill's own line (what it makes), else the first line of its description */
  summary: z.string(),
  /** a kept skill at its own pack path only (skills/<pack>/<name>/SKILL.md): Trina's example, the language of its text,
   * and where it comes from. A team skill of the same name anywhere else has none of them (it is not Trina's) */
  example: PackExample.optional(),
  locale: Locale.optional(),
  source: PackSkillSource.optional(),
})
export type PreparedSkill = z.infer<typeof PreparedSkill>
/** The team folder's documents are counted up to this many (more: "100개 넘게"). */
export const TEAM_FOLDER_COUNT_MAX = 100
/**
 * GET /api/skills/examples: what the team prepared, read as the caller (any role; the welcome state stays for owners
 * and admins). Nothing in it is owner-only: no company profile (only whether one is saved), nothing to install.
 */
export const TeamPrepared = z.object({
  /** the caller's team and group skills (their own GET /api/skills, personal skills left out): the landing skill first,
   * then the kept skills at their pack path (자연스러운 글, 카드뉴스, 홍보 영상, 회사 소개서), then the others by name */
  skills: z.array(PreparedSkill),
  /** the team group's folder (the welcome steps' groups/<team>/), its documents counted as the caller, all levels down,
   * up to TEAM_FOLDER_COUNT_MAX (`more`: the count stopped there). The steps' own brand folder, the group's skills
   * folder, dot files and system files do not count; `without` names those two folders inside it (the ready question
   * tells the AI to leave them out too). A count is reused for up to 45 seconds; the caller's own change in the folder
   * drops it. null: no team group, or the caller cannot read its folder */
  teamFolder: z.object({ path: z.string(), files: z.number().int().nonnegative(), more: z.boolean(), without: z.array(z.string()) }).nullable(),
  /** the skill the invite opens (the welcome steps' landing skill), only when the caller can use it */
  landing: z.string().nullable(),
  /** the caller ran a team skill ("/name", a skill form or the skill tool) in an answer that finished */
  ranTeamSkill: z.boolean(),
  /** a company profile is saved (the profile itself is not sent) */
  hasProfile: z.boolean(),
})
export type TeamPrepared = z.infer<typeof TeamPrepared>
/** Why a skill entry does not load (R2-SKILL-03). The screens translate the code. */
export const SkillProblem = z.enum(['too_large', 'header', 'location', 'name', 'name_folder', 'description', 'compatibility',
  // a whole folder, for the people who manage it: more entries than the server reads (1,000 per skills folder), or more
  // team rule files than the AI follows (10)
  'too_many', 'too_many_rules',
  // the skill loads, but its metadata `inputs` is not a valid form (./skill-inputs.ts): it runs without its form
  'inputs'])
export type SkillProblem = z.infer<typeof SkillProblem>
export const SkillIssue = z.object({ path: z.string(), problem: SkillProblem })
export type SkillIssue = z.infer<typeof SkillIssue>

/** skills/ itself or a folder below it (at most two levels: skills/재무/월말). */
export const SkillFolderPath = RelPath.refine((p) => {
  const segs = p.split('/')
  // the team's skills/ (two levels below at most), or a group's groups/<folder>/skills (docs/DECISIONS.md "Group skills")
  return (segs[0] === 'skills' && segs.length <= 3) || (segs[0] === 'groups' && !!segs[1] && segs[2] === 'skills' && segs.length <= 5)
}, { message: 'must be skills/ or a group\'s groups/<folder>/skills, or a folder inside it (at most two levels)' })

/** A skill's name: one line, no slash (it is typed after "/" in the composer). */
export const SkillName = z.string().trim().min(1).max(60).refine((s) => !s.includes('/') && !/[\r\n]/.test(s), { message: 'one line, no "/"' })
export const SkillDescription = z.string().trim().max(300)
export const SKILL_CONTENT_MAX = 16_000
export const SkillContent = z.string().max(SKILL_CONTENT_MAX)

export const SkillSuggestionStatus = z.enum(['pending', 'approved', 'rejected'])
export type SkillSuggestionStatus = z.infer<typeof SkillSuggestionStatus>

/** Members contribute (docs/DECISIONS.md "MC"): skill folders from a member's own computer go as one batch of
 * suggestions; at most `batch` folders in one send, and at most `open` suggestions of one member waiting at a time
 * (every kind of suggestion counts). */
export const CONTRIBUTE_LIMITS = { batch: 10, open: 20 } as const

/** Where the suggestion comes from: an answer in one of the caller's own chats, or a file in their own folder. */
export const SkillSuggestionSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('message'), chatId: Uuid7, messageId: Uuid7 }),
  z.object({ kind: z.literal('file'), path: RelPath }),
])
export type SkillSuggestionSource = z.infer<typeof SkillSuggestionSource>

export const SkillSuggestion = z.object({
  id: Uuid7,
  status: SkillSuggestionStatus,
  targetFolder: RelPath,
  name: z.string(),
  description: z.string(),
  content: z.string(),
  /** a chat answer, the file path (users/<id>/… of the suggester), or a skill folder from the suggester's computer
   * (`folder`, docs/DECISIONS.md "MC"; path null) */
  source: z.object({ kind: z.enum(['message', 'file', 'folder', 'edit']), path: RelPath.nullable() }),
  suggester: UserRef,
  reviewer: UserRef.nullable(),
  reviewNote: z.string().nullable(),
  /** the skills/ file it became */
  resultPath: RelPath.nullable(),
  createdAt: IsoTime,
  reviewedAt: IsoTime.nullable(),
  /** the caller manages the target folder (may register or turn it down); a skill folder: only owners and admins */
  canReview: z.boolean(),
  /** source `folder` only: what the folder holds (its files and sizes, never their content but SKILL.md's, which is
   * `content`); approving writes skills/<name>/ with them. Absent for other kinds and from older servers */
  folder: z.object({
    app: ShareApp,
    /** the SKILL.md's metadata title, if any */
    title: z.string().nullable(),
    /** `text`: a text file's content (not SKILL.md's: that is `content`), only in GET …/:id for a reviewer of a waiting
     * suggestion, so the owner reads everything the team's AI would read */
    files: z.array(z.object({ path: z.string(), bytes: z.number().int().nonnegative(), text: z.string().optional() })),
    /** script files left out: the team never runs them */
    scriptsDropped: z.number().int().nonnegative(),
    /** it names a path on the member's computer: it may not work for the team */
    personalPath: z.boolean(),
    /** a team skill of the same name the reviewer can see when it came */
    sameName: z.object({ path: z.string(), title: z.string() }).nullable(),
  }).nullable().optional(),
  /** the batch it came with (one Inbox line per batch); null for a suggestion sent alone */
  batchId: z.string().nullable().optional(),
  /** the target is a group's skills folder (groups/<folder>/skills/…): that group by its current name; its members who
   * may write the folder review it (docs/DECISIONS.md "Group skills") */
  targetGroup: SkillGroupRef.optional(),
  /** source `edit`: a suggested edit to an existing skill (docs/decisions/20261130-team-skill-edit-suggestions.md).
   * `description` is the suggester's one-line reason. `files`: each file the edit changes, with its diff against the
   * skill's text NOW (in GET …/:id and the lists for a reviewer of a waiting one; the suggester's own list too). `stale`:
   * the skill changed since the suggester's version (`baseVersion`; `currentVersion` now): the diff still shows what
   * applying it would do to the current text. `gone`: the skill is not there any more (it can only be declined). */
  edit: z.object({
    skill: z.object({ path: RelPath, name: z.string(), title: z.string() }),
    baseVersion: z.number().int().nullable(),
    currentVersion: z.number().int().nullable(),
    stale: z.boolean(),
    gone: z.boolean(),
    files: z.array(z.object({ path: z.string(), change: z.enum(['added', 'removed', 'changed']), diff: z.string().nullable(), added: z.number().int(), removed: z.number().int(), truncated: z.boolean() })),
  }).optional(),
})
export type SkillSuggestion = z.infer<typeof SkillSuggestion>

/** Edits and versions of a skill (docs/decisions/20261130-team-skill-edit-suggestions.md): at most `files` text files in
 * one edit, each at most `fileChars`; the reason and a version's line at most `line` characters. */
export const SKILL_EDIT_LIMITS = { files: 30, fileChars: 100_000, line: 200 } as const

/** One version of a skill: v1, v2, … with who saved it and its "what changed" line. */
export const SkillVersion = z.object({
  id: z.string(),
  number: z.number().int().positive(),
  at: IsoTime,
  /** who saved it (null: before versions were kept) */
  actor: UserRef.nullable(),
  /** saved by their AI in a chat (after they confirmed) */
  byAi: z.boolean(),
  /** the line: `ai` drafted from the diff, `person` written by `noteBy`, `files` the changed files' paths (", "), until
   * the AI's line comes or when there is no AI; `suggestion` the suggester's reason; `restore` (empty: the screens say
   * "Restored v<restoredFrom>"); `earlier` the text as it was before versions were kept (empty) */
  note: z.string(),
  noteSource: z.enum(['ai', 'person', 'files', 'suggestion', 'restore', 'earlier']),
  noteBy: UserRef.nullable(),
  /** applied from an edit suggestion: who suggested it */
  suggestion: z.object({ id: z.string(), suggester: UserRef }).nullable(),
  restoredFrom: z.number().int().nullable(),
  files: z.array(z.object({ path: z.string(), bytes: z.number().int().nonnegative() })),
  /** the skill's text now */
  current: z.boolean(),
})
export type SkillVersion = z.infer<typeof SkillVersion>
export const SkillVersions = z.object({
  /** the skill's SKILL.md (or its one .md file) */
  path: RelPath,
  name: z.string(),
  /** what people read (skillTitle) */
  title: z.string(),
  /** newest first */
  items: z.array(SkillVersion),
  /** the caller may change the skill: restore, edit a line, edit */
  canChange: z.boolean(),
})
export type SkillVersions = z.infer<typeof SkillVersions>
export const SkillVersionDiff = z.object({
  number: z.number().int().positive(),
  /** the version it is compared with (null: the first) */
  against: z.number().int().nullable(),
  files: z.array(z.object({ path: z.string(), change: z.enum(['added', 'removed', 'changed']), diff: z.string().nullable(), added: z.number().int(), removed: z.number().int(), truncated: z.boolean() })),
})
export type SkillVersionDiff = z.infer<typeof SkillVersionDiff>
/** GET /api/skills/edit: a skill's text files to edit, its version now, and what the caller may do with an edit. */
export const SkillEditDraft = z.object({
  path: RelPath,
  name: z.string(),
  title: z.string(),
  /** the version the text is (null: versions are not kept on this server) */
  version: z.number().int().nullable(),
  /** text files with their text; other files (pictures) with `text` null: they stay as they are */
  files: z.array(z.object({ path: z.string(), bytes: z.number().int().nonnegative(), text: z.string().nullable(), sha256: z.string().optional() })),
  /** save at once (the caller may change the skill) */
  canChange: z.boolean(),
  /** send it as a suggestion (someone manages the skill's folder; never a guest) */
  canSuggest: z.boolean(),
  /** with canSuggest: who would review it (active people who manage the skill's folder, the caller left out), the
   * first names by name and how many more (QA 12-03 #32). Absent: an older server, or not a suggestion. */
  reviewers: z.object({ names: z.array(z.string()).max(3), more: z.number().int().nonnegative() }).optional(),
})
export type SkillEditDraft = z.infer<typeof SkillEditDraft>
/** `baseSha256`: the file's hash as the editor read it (GET /api/skills/edit); a file changed since is refused (409) */
const EditFiles = z.array(z.object({ path: z.string().min(1).max(400), text: z.string().max(SKILL_EDIT_LIMITS.fileChars), baseSha256: z.string().max(128).nullable().optional() })).min(1).max(SKILL_EDIT_LIMITS.files)
/** POST /api/skills/edit/save (the caller may change the skill) and /api/skills/edit/suggest: the files' new text (only
 * text files the skill has), the version it was written on, and the line (a suggestion's reason: required). */
export const SaveSkillEditBody = z.object({ path: RelPath, baseVersion: z.number().int().nullable(), files: EditFiles, note: z.string().trim().max(SKILL_EDIT_LIMITS.line).default('') }).strict()
export const SuggestSkillEditBody = z.object({ path: RelPath, baseVersion: z.number().int().nullable(), files: EditFiles, note: z.string().trim().min(1).max(SKILL_EDIT_LIMITS.line) }).strict()
export const SkillVersionRef = z.object({ path: RelPath, number: z.coerce.number().int().positive() })
export const SetSkillVersionNoteBody = z.object({ path: RelPath, number: z.number().int().positive(), note: z.string().trim().max(SKILL_EDIT_LIMITS.line) }).strict()
export const RestoreSkillVersionBody = z.object({ path: RelPath, number: z.number().int().positive() }).strict()

/** POST /api/skills/suggestions/batch (docs/DECISIONS.md "MC"): skill folders a member picked on their computer, as
 * the browser read them (lib/skillScan.ts: a skill with a key never leaves the computer). The server checks each one
 * again with the checks of 내 스킬 가져오기 (skills/share-check.ts) and makes one suggestion per skill that passes. */
export const ContributeSkillsBody = z.object({
  /** whose folder: claude (default) or codex */
  app: ShareApp.optional(),
  skills: z.array(ShareSkillIn).min(1).max(CONTRIBUTE_LIMITS.batch),
}).strict()
export type ContributeSkillsBody = z.infer<typeof ContributeSkillsBody>
/** A skill of the batch the server did not take: the checks of 내 스킬 가져오기 (secret, scripts, plugin, too_big,
 * not_skill), or `pending`: the member already suggested a skill folder of that name that still waits. */
export const ContributeRefusal = z.object({ name: z.string(), reason: z.enum([...ShareExcludedReason.options, 'pending']), detail: z.string().nullable() })
export type ContributeRefusal = z.infer<typeof ContributeRefusal>
export const ContributedSkills = z.object({
  /** the batch (null when nothing was taken) */
  batchId: z.string().nullable(),
  items: z.array(SkillSuggestion),
  refused: z.array(ContributeRefusal),
})
export type ContributedSkills = z.infer<typeof ContributedSkills>

export const CreateSkillSuggestionBody = z.object({
  source: SkillSuggestionSource,
  targetFolder: SkillFolderPath.default('skills'),
  name: SkillName,
  description: SkillDescription.default(''),
  content: SkillContent.refine((s) => s.trim().length > 0, { message: 'empty' }),
})
export const ApproveSkillSuggestionBody = z.object({
  targetFolder: SkillFolderPath,
  /** a skill folder (source `folder`): its folder name, lowercase letters, digits and hyphens, at most 64; another
   * suggestion's name at most 60 (the server checks which applies) */
  name: z.string().trim().min(1).max(64).refine((s) => !s.includes('/') && !/[\r\n]/.test(s), { message: 'one line, no "/"' }),
  /** at most 300 characters, a skill folder's at most 1024 (the server checks which applies) */
  description: z.string().trim().max(1024),
  /** at most SKILL_CONTENT_MAX characters, a skill folder's SKILL.md body at most a skill file's size (the server
   * checks which applies) */
  content: z.string().max(SKILL_SHARE_LIMITS.fileBytes).refine((s) => s.trim().length > 0, { message: 'empty' }),
  /** file name without .md (default: from the name) */
  fileName: z.string().trim().min(1).max(80).optional(),
})
export const RejectSkillSuggestionBody = z.object({ note: z.string().trim().max(500).optional() })
export const SkillSuggestionsQuery = PageQuery.extend({
  /** mine: what I suggested; review: suggestions for folders I manage */
  scope: z.enum(['mine', 'review']).default('mine'),
  status: SkillSuggestionStatus.optional(),
})

export const SkillsOverview = z.object({
  /** skills folders the caller may change (write): they review suggestions for these and below */
  managedFolders: z.array(RelPath),
  /** skills folders the caller can see, to suggest into */
  suggestFolders: z.array(RelPath),
  /** a group's skills folder among suggestFolders (groups/<folder>/skills and below) → the group now (its name may differ
   * from its folder's), so the suggestion dialog says "<group> skills" as the Team skills page does. Absent from older
   * servers: the folder's name stands in */
  suggestGroups: z.record(z.string(), SkillGroupRef).optional(),
  /** pending suggestions the caller may review */
  pendingReview: z.number().int().nonnegative(),
  /** the caller's own suggestions still waiting */
  myPending: z.number().int().nonnegative(),
  /** open share proposals that others made to a group whose skills folder the caller may write (docs/DECISIONS.md
   * "Group skills"): the caller may apply them (GET /api/skill-shares?scope=review). Absent from older servers: 0 */
  sharesToReview: z.number().int().nonnegative().optional(),
  /** what the AI's instructions hold of the caller's skills (server/src/chat/skill-list.ts): every name while they
   * fit in the list's budget, descriptions while they fit; the rest the AI finds with find_skills. Team rules: how many
   * skills/*.md rule files there are and how many the AI follows (the first 10). Absent from older servers. */
  aiList: z.object({
    skills: z.number().int().nonnegative(),
    described: z.number().int().nonnegative(),
    nameOnly: z.number().int().nonnegative(),
    unlisted: z.number().int().nonnegative(),
    /** the list did not fit: some descriptions (or names) are left out of it */
    cut: z.boolean(),
    rules: z.number().int().nonnegative(),
    rulesFollowed: z.number().int().nonnegative(),
  }).optional(),
})
export type SkillsOverview = z.infer<typeof SkillsOverview>

/** One change under skills/ (by a person or by the AI), with the link to its version history. Admin > 팀 스킬 변경. */
export const SkillChange = z.object({
  id: z.string(),
  at: IsoTime,
  actor: UserRef.nullable(),
  path: RelPath,
  change: z.enum(['create', 'update', 'delete', 'move', 'restore']),
  /** move: the old path */
  from: RelPath.nullable(),
  /** the AI saved it in a chat turn (after the person confirmed) */
  byAi: z.boolean(),
  /** a skill (with a name header) or a team rule (no header); null for deletions and folders */
  kind: z.enum(['skill', 'rule', 'folder', 'other']).nullable(),
  /** a change in a group's skills folder (groups/<folder>/skills/): the group as it was named then; id null when no
   * group had that folder any more */
  group: z.object({ id: z.string().nullable(), name: z.string() }).optional(),
  /** a change in a project's skills folder (projects/<name>/skills/): the project as it was named then; id null when no
   * project had that folder any more */
  project: z.object({ id: z.string().nullable(), name: z.string() }).optional(),
  /** an applied edit suggestion: who suggested it (`actor` is the person who applied it) */
  suggestedBy: UserRef.optional(),
})
export type SkillChange = z.infer<typeof SkillChange>

/** A skill level as a move names it (server/src/skills/move.ts). */
export const SkillLevel = z.discriminatedUnion('level', [
  z.object({ level: z.literal('team') }),
  z.object({ level: z.literal('group'), groupId: z.string().min(1).max(64) }),
  z.object({ level: z.literal('project'), projectId: z.string().min(1).max(64) }),
  z.object({ level: z.literal('personal') }),
])
export type SkillLevel = z.infer<typeof SkillLevel>
/** One place a skill can move to, with who gains and who loses it. `blocked`: why it cannot go there (shown, not
 * offered); `token` binds a move to the files and the target as shown (every file's hash). */
export const SkillMoveTarget = z.object({
  to: SkillLevel,
  /** "팀 전체", "리드 부서", "견적 프로젝트 채팅", "나만" */
  label: z.string(),
  people: z.number().int().nonnegative(),
  gained: z.number().int().nonnegative(),
  lost: z.number().int().nonnegative(),
  /** who may change it there (the folder rules), and how many of them may not change it now */
  editors: z.number().int().nonnegative(),
  editorsGained: z.number().int().nonnegative(),
  blocked: z.string().optional(),
  token: z.string().optional(),
})
export type SkillMoveTarget = z.infer<typeof SkillMoveTarget>
/** Where a skill can move ("옮기기" on the Skills page): where it is, its files, its whole text (shown when a move
 * reaches more people) and each other level. */
export const SkillMoveOptions = z.object({
  path: RelPath,
  name: z.string(),
  from: z.object({ label: z.string(), people: z.number().int().nonnegative(), level: z.enum(['team', 'group', 'project', 'personal']) }),
  files: z.array(z.object({ path: RelPath, size: z.number().int().nonnegative() })),
  text: z.string(),
  targets: z.array(SkillMoveTarget),
})
export type SkillMoveOptions = z.infer<typeof SkillMoveOptions>
export const MoveSkillBody = z.object({ path: RelPath, to: SkillLevel, token: z.string().min(1).max(128) })
export const MoveSkillResult = z.object({ path: RelPath, name: z.string(), from: z.string(), to: z.string() })
export type MoveSkillResult = z.infer<typeof MoveSkillResult>

/** Admin > 멤버 / 그룹 "팀 스킬 관리": a write rule on skills/ or a subfolder for one person or group. */
export const SkillManagerSubject = z.discriminatedUnion('subjectType', [
  z.object({ subjectType: z.literal('user'), subjectId: z.string().min(1).max(64) }),
  z.object({ subjectType: z.literal('group'), subjectId: z.string().min(1).max(64) }),
])
export const SkillManagerGrant = z.object({
  subjectType: z.enum(['user', 'group']),
  subjectId: z.string(),
  /** skills or skills/<sub> */
  path: RelPath,
})
export type SkillManagerGrant = z.infer<typeof SkillManagerGrant>
export const SkillManagersResponse = z.object({
  /** skills/ and its folders (two levels), to pick the scope from */
  folders: z.array(RelPath),
  /** every write rule for a person or group on skills/ or below */
  items: z.array(SkillManagerGrant),
})
export type SkillManagersResponse = z.infer<typeof SkillManagersResponse>
export const SetSkillManagerBody = z.intersection(SkillManagerSubject, z.object({ path: SkillFolderPath.default('skills'), enabled: z.boolean() }))

export const SKILLS = {
  popularSkills: endpoint({ method: 'GET', path: '/api/skills/popular', auth: 'user', owner: 'B', response: PopularSkills, summary: 'Last 30 days of usage counts for currently readable skills, with no user identities or prompts.' }),
  skillExamples: endpoint({ method: 'GET', path: '/api/skills/examples', auth: 'user', owner: 'B', response: TeamPrepared, summary: 'What the team prepared, read as the caller (Home\'s first screen): the team and group skills they can use with Trina\'s example for a kept skill at its own pack path, the team folder\'s document count (as the caller, all levels down, at most 100, without the brand folder and system files; null when they cannot read it), the invite\'s skill when they can use it, whether they ran a team skill, and whether a company profile is saved.' }),
  listSkills: endpoint({ method: 'GET', path: '/api/skills', auth: 'user', owner: 'B', query: z.object({ shadowed: z.literal('1').optional(), groups: z.literal('1').optional(), projectId: z.string().min(1).max(64).optional(), projects: z.literal('1').optional() }), response: z.object({ items: z.array(SkillInfo) }), summary: 'Skills the caller can use: skills/**/*.md with a name header that the caller can read, the skills of the groups they belong to (groups/<folder>/skills/, with `group`), and their own personal skills (users/<caller>/skills/), by name. One name: personal > group > team > project. `?projectId=` is the list of a chat in that project (its skills with `project`, while the caller sees it). `?shadowed=1` also lists the skills that lost to a better tier, each with `shadowedBy` (the Team skills page); `?groups=1` (owner and admins only) adds the skills of the groups they are not in, each with `group` and `notMember`, to manage them; `?projects=1` adds the skills of every project the caller sees, each with `project` and, when a wider skill of its name runs instead, `shadowedBy`.' }),
  skillMoveOptions: endpoint({ method: 'GET', path: '/api/skills/move', auth: 'user', owner: 'B', query: z.object({ path: RelPath }), response: SkillMoveOptions, summary: 'Where one of the caller\'s skills can move: its files, its whole text and each other level with who gains and who loses it (counts only), or why not.' }),
  moveSkill: endpoint({ method: 'POST', path: '/api/skills/move', auth: 'user', owner: 'B', body: MoveSkillBody, response: MoveSkillResult, summary: 'Move a skill to another level (write on both places, no skill of that name there, a SKILL.md folder for a project). `token` comes from GET /api/skills/move: a changed file or target refuses (409). Audited (`skills.move`, with both levels and the counts) and announced like every skill change.' }),
  listSkillIssues: endpoint({ method: 'GET', path: '/api/skills/issues', auth: 'user', owner: 'B', response: z.object({ items: z.array(SkillIssue) }), summary: 'Skill entries the caller can read that do not load: an invalid SKILL.md (also a name that is not its folder name) or a legacy file with a broken header.' }),
  skillsOverview: endpoint({ method: 'GET', path: '/api/skills/overview', auth: 'user', owner: 'B', response: SkillsOverview, summary: 'The skills folders the caller manages / can suggest into, and how many suggestions wait.' }),
  listSkillSuggestions: endpoint({ method: 'GET', path: '/api/skills/suggestions', auth: 'user', owner: 'B', query: SkillSuggestionsQuery, response: page(SkillSuggestion), summary: 'My suggestions, or (scope=review) the suggestions for skills folders I manage. Nobody else sees them.' }),
  getSkillSuggestion: endpoint({ method: 'GET', path: '/api/skills/suggestions/:id', auth: 'user', owner: 'B', response: SkillSuggestion, summary: 'One suggestion: its suggester and the managers of its target folder only (404 for anyone else).' }),
  createSkillSuggestion: endpoint({ method: 'POST', path: '/api/skills/suggestions', auth: 'user', owner: 'B', status: 201, body: CreateSkillSuggestionBody, response: SkillSuggestion, summary: 'Suggest as skill: from an answer in my chat or a file in my folder; stored on the server (not in skills/); the managers of the target folder are told.' }),
  contributeSkills: endpoint({ method: 'POST', path: '/api/skills/suggestions/batch', auth: 'user', owner: 'B', status: 201, body: ContributeSkillsBody, response: ContributedSkills, summary: 'Members contribute: skill folders from my own computer (read in the browser, keys left there) as one batch of suggestions, each checked again like the skill shares of owners (secrets, scripts, size, names, paths); stored outside the team files until an owner or admin approves; the owners and admins get one Inbox line.' }),
  approveSkillSuggestion: endpoint({ method: 'POST', path: '/api/skills/suggestions/:id/approve', auth: 'user', owner: 'B', body: ApproveSkillSuggestionBody, response: SkillSuggestion, summary: 'Register: a manager of the target folder writes it under skills/ (audited, version history); the suggester is told.' }),
  suggestionAsEdit: endpoint({ method: 'POST', path: '/api/skills/suggestions/:id/as-edit', auth: 'user', owner: 'B', body: z.object({ path: RelPath }).strict(), response: SkillSuggestion, summary: 'A waiting new-skill suggestion whose name a skill already has becomes an edit suggestion to that skill (its reviewer, who may read the skill): its text replaces the skill\'s instructions (the header stays), a skill folder\'s other text files go with it.' }),
  skillVersions: endpoint({ method: 'GET', path: '/api/skills/versions', auth: 'user', owner: 'B', query: z.object({ path: RelPath }), response: SkillVersions, summary: 'A skill\'s versions (v1, v2, …), newest first, with who saved each, its "what changed" line and the suggestion it applied; for anyone who may read the skill (404 otherwise).' }),
  skillVersionDiff: endpoint({ method: 'GET', path: '/api/skills/versions/diff', auth: 'user', owner: 'B', query: SkillVersionRef, response: SkillVersionDiff, summary: 'What one version changed against the one before it, per file.' }),
  setSkillVersionNote: endpoint({ method: 'PUT', path: '/api/skills/versions/note', auth: 'user', owner: 'B', body: SetSkillVersionNoteBody, response: SkillVersion, summary: 'Change a version\'s "what changed" line (people who may change the skill; audited).' }),
  restoreSkillVersion: endpoint({ method: 'POST', path: '/api/skills/versions/restore', auth: 'user', owner: 'B', body: RestoreSkillVersionBody, response: SkillVersion, summary: 'Put a skill back as it was at one version: its files written as the caller (version history, the change notice), files added since moved to the trash; a new version "Restored vN". People who may change the skill; audited.' }),
  skillEditDraft: endpoint({ method: 'GET', path: '/api/skills/edit', auth: 'user', owner: 'B', query: z.object({ path: RelPath }), response: SkillEditDraft, summary: 'A skill\'s text files to edit, its version now, and whether the caller may save at once or suggest.' }),
  saveSkillEdit: endpoint({ method: 'POST', path: '/api/skills/edit/save', auth: 'user', owner: 'B', body: SaveSkillEditBody, response: SkillVersion, summary: 'Save an edit at once as a new version (the caller may change the skill): only text files the skill has; a SKILL.md that would not load is refused.' }),
  suggestSkillEdit: endpoint({ method: 'POST', path: '/api/skills/edit/suggest', auth: 'user', owner: 'B', status: 201, body: SuggestSkillEditBody, response: SkillSuggestion, summary: 'Suggest an edit to a team or group skill the caller can read (never a guest): stored on the server with a one-line reason until a manager of its folder applies it (a new version, the suggester credited) or declines it.' }),
  rejectSkillSuggestion: endpoint({ method: 'POST', path: '/api/skills/suggestions/:id/reject', auth: 'user', owner: 'B', body: RejectSkillSuggestionBody, response: SkillSuggestion, summary: 'Turn down: a manager of the target folder turns it down; the suggester is told.' }),
  listSkillChanges: endpoint({ method: 'GET', path: '/api/admin/skill-changes', auth: 'admin', owner: 'A', stepUp: 'member-view', query: PageQuery, response: page(SkillChange), summary: 'Every create / edit / move / delete under skills/ (people and AI), newest first.' }),
  listSkillManagers: endpoint({ method: 'GET', path: '/api/admin/skill-managers', auth: 'admin', owner: 'A', response: SkillManagersResponse, summary: 'Who manages team skills: the write rules for people and groups on skills/ and its folders.' }),
  setSkillManager: endpoint({ method: 'PUT', path: '/api/admin/skill-managers', auth: 'admin', owner: 'A', body: SetSkillManagerBody, response: SkillManagersResponse, summary: '"Manages team skills" on / off for a person or group on skills/ or a subfolder: adds or removes their write rule there (audited, like Admin > folder access).' }),
} as const
