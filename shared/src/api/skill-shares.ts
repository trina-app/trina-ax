// 내 스킬 가져오기 (docs/DECISIONS.md "SK — 내 스킬 가져오기"): an owner or admin brings the skills they use with Claude to
// the team, from a picked .claude folder (the browser or the desktop app) or from Claude Code through the team
// connector (the `share_skills` tool). Nothing reaches the team before [팀에 공유]: the candidates wait as a share
// proposal staged outside the team files, the server checks every one of them (shape, secrets, scripts, plugin, size,
// personal paths, a team skill of the same name) and one AI turn without tools judges them (recommended or not, with a
// one-line reason; the CLAUDE.md lines that fit the team become one team rule). Applying writes what the person
// ticked as them (FileService.humanSave, like approving a suggestion: folder rules, versions, the skills/ change log,
// 409 on a file that appeared meanwhile). A share belongs to the person who made it: only they see and apply it.
// Members cannot make one (their way stays "스킬로 제안"). Route module: server/src/routes/skill-shares.ts.
// Group skills (docs/DECISIONS.md "Group skills"): a share goes to the team (skills/) or to one of the proposer's groups
// (groups/<folder>/skills/), stored with it (`targetGroup`) and chosen with the share_skills tool's `group` or on the
// share page (PATCH). A share to a group is also seen, reviewed and applied by that group's members who may write its
// skills folder (`canApply`); the checks and the AI's judgement compare it with the group's skills and the team's.
import { z } from 'zod'
import { empty, endpoint } from './endpoint'
import { IsoTime } from './common'

/** A group a skill or a proposal belongs to (docs/DECISIONS.md "Group skills"): its id and current name. */
export const SkillGroupRef = z.object({ id: z.string(), name: z.string() })
export type SkillGroupRef = z.infer<typeof SkillGroupRef>

export const SKILL_SHARE_LIMITS = {
  /** one file of a skill (the team's own skill file cap, chat/skills.ts SKILL_FILE_MAX_BYTES) */
  fileBytes: 512 * 1024,
  /** every file of one skill together */
  skillBytes: 1024 * 1024,
  /** files of one skill */
  skillFiles: 30,
  /** skills in one share from a picked folder */
  skills: 200,
  /** skills in one share from Claude Code (`share_skills`) */
  connectorSkills: 50,
  /** names of skills the sender left out */
  excluded: 500,
  /** CLAUDE.md as sent (user and project files joined) */
  ruleInBytes: 64 * 1024,
  /** the team rule the server keeps from it (a team rule file is cut there: chat/prompt.ts teamRuleFiles) */
  ruleChars: 4000,
  /** remote MCP servers in one share */
  tools: 20,
  /** days a share waits before it expires (its staged files are deleted then) */
  days: 7,
} as const

/** Text files a skill may carry (anything else is not sent; script files are dropped or exclude the skill: K). */
export const SHARE_TEXT_EXTENSIONS = ['md', 'markdown', 'txt', 'json', 'yaml', 'yml', 'csv', 'tsv', 'html', 'htm', 'xml', 'svg'] as const
/** Small images a skill may carry (base64, at most `fileBytes` each). */
export const SHARE_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp'] as const
/** Code files: never run by the team (chat/prompt.ts: bundled scripts cannot execute). A skill whose SKILL.md tells the
 * AI to run one is excluded (`scripts`); otherwise they are left out and the skill goes without them. */
export const SHARE_SCRIPT_EXTENSIONS = ['py', 'sh', 'bash', 'zsh', 'js', 'mjs', 'cjs', 'ts', 'rb', 'pl', 'php', 'ps1', 'bat', 'cmd', 'go', 'rs', 'java', 'kt', 'swift', 'lua', 'r', 'exe', 'bin', 'dylib', 'so', 'dll', 'jar'] as const

/** How a share arrived: a folder picked or dropped in the browser or the desktop app, or sent through the team
 * connector by Claude Code or by Codex (`share_skills`). */
export const SkillShareSource = z.enum(['browser', 'desktop', 'claude_code', 'codex'])
export type SkillShareSource = z.infer<typeof SkillShareSource>
/** The connector's sources (an app sent it, the person did not pick a folder). */
export const CONNECTOR_SHARE_SOURCES = ['claude_code', 'codex'] as const satisfies readonly SkillShareSource[]
/** Whose folder the skills came from: Claude's (~/.claude, a project's .claude) or Codex's (~/.codex: skills, custom
 * prompts as commands, AGENTS.md as the rule, config.toml's remote MCP servers as tools; docs/DECISIONS.md "W5"). */
export const ShareApp = z.enum(['claude', 'codex'])
export type ShareApp = z.infer<typeof ShareApp>

/** Where a candidate came from: ~/.claude/skills or ~/.codex/skills (user), a project's .claude/skills or
 * .codex/skills (project), a plugin's skills (plugin: always excluded), ~/.claude/commands/*.md or Codex's
 * ~/.codex/prompts/*.md (command: listed under 그 밖에). */
export const ShareOrigin = z.enum(['user', 'project', 'plugin', 'command'])
export type ShareOrigin = z.infer<typeof ShareOrigin>

/** A path inside the skill folder ("SKILL.md", "templates/quote.md"): forward slashes, no "..", no leading "/". */
export const ShareRelPath = z.string().min(1).max(300)
  .refine((p) => !p.startsWith('/') && !p.includes('\\') && !p.includes('\u0000') && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..'), { message: 'a path inside the skill folder' })

/** One file of a skill. A script file (SHARE_SCRIPT_EXTENSIONS) goes up as its path with `text: ''`: the server judges
 * whether the skill needs it (excluded `scripts`) or goes without it (scriptsDropped), and never keeps a script's
 * content even when a sender includes it. Other binary files are not sent. */
export const ShareFileIn = z.object({
  path: ShareRelPath,
  /** a text file as it is */
  text: z.string().max(SKILL_SHARE_LIMITS.fileBytes).optional(),
  /** a small image, base64 */
  base64: z.string().max(Math.ceil(SKILL_SHARE_LIMITS.fileBytes / 3) * 4).optional(),
}).strict().refine((f) => (f.text === undefined) !== (f.base64 === undefined), { message: 'text or base64, one of them' })
export type ShareFileIn = z.infer<typeof ShareFileIn>

export const ShareSkillIn = z.object({
  /** the skill's folder name ("weekly-report"); a command: its file name without .md */
  name: z.string().min(1).max(100),
  origin: ShareOrigin.default('user'),
  /** a project skill: the project folder's own name (shown; never a full path) */
  project: z.string().max(100).optional(),
  files: z.array(ShareFileIn).min(1).max(SKILL_SHARE_LIMITS.skillFiles),
}).strict()
export type ShareSkillIn = z.infer<typeof ShareSkillIn>

/** Why the sender left a skill out before sending (only its name goes up, never its content). */
export const ShareExcludedReason = z.enum(['secret', 'too_big', 'plugin', 'scripts', 'not_skill'])
export type ShareExcludedReason = z.infer<typeof ShareExcludedReason>
export const ShareExcludedIn = z.object({
  name: z.string().min(1).max(100),
  origin: ShareOrigin.optional(),
  reason: ShareExcludedReason,
  /** secret: its kind as shared/src/secrets.ts names it ("slack", "openai") */
  kind: z.string().max(40).optional(),
}).strict()
export type ShareExcludedIn = z.infer<typeof ShareExcludedIn>

/** A remote MCP server (Streamable HTTP, https) offered to the team as a connection template (docs/INTEGRATIONS.md
 * "Templates"): each member connects it with their own key or sign-in. There is no field for a key. */
export const ShareToolIn = z.object({
  name: z.string().min(1).max(80),
  url: z.string().min(1).max(500),
  auth: z.enum(['bearer', 'header', 'oauth']),
  /** auth "header": the header's name */
  header: z.string().max(80).optional(),
}).strict()
export type ShareToolIn = z.infer<typeof ShareToolIn>

export const CreateSkillShare = z.object({
  source: SkillShareSource,
  /** whose folder: absent = claude (a Codex connector share is always codex) */
  app: ShareApp.optional(),
  /** how the sender names where it looked (".claude", ".claude/skills"): the list's source line */
  where: z.string().max(100).optional(),
  skills: z.array(ShareSkillIn).max(SKILL_SHARE_LIMITS.skills),
  excluded: z.array(ShareExcludedIn).max(SKILL_SHARE_LIMITS.excluded).optional(),
  /** CLAUDE.md (Codex: AGENTS.md) as it is: the server keeps only the lines that fit the team, as one team rule */
  rule: z.object({ text: z.string().min(1).max(SKILL_SHARE_LIMITS.ruleInBytes) }).strict().optional(),
  /** remote MCP servers (Claude Code's own list, or a picked .codex folder's config.toml read in the browser), each
   * without a key; the server checks them again for every source */
  tools: z.array(ShareToolIn).max(SKILL_SHARE_LIMITS.tools).optional(),
  /** Claude Code only: how many project folders it looked in */
  projects: z.number().int().min(0).max(100).optional(),
  /** Claude Code only: the names it would pick (the server judges again) */
  picked: z.array(z.string().max(100)).max(SKILL_SHARE_LIMITS.connectorSkills).optional(),
  /** where it goes: the id of one of the proposer's groups whose skills folder they may write; absent or null: the
   * team (skills/) */
  group: z.string().min(1).max(100).nullable().optional(),
}).strict()
export type CreateSkillShare = z.infer<typeof CreateSkillShare>

/** checking: the AI's judgement is still running (the deterministic checks are in) · ready: waiting for [팀에 공유] ·
 * applied · dismissed (나중에 하기 / 그만 찾기) · expired (after SKILL_SHARE_LIMITS.days; staged files deleted) */
export const SkillShareStatus = z.enum(['checking', 'ready', 'applied', 'dismissed', 'expired'])
export type SkillShareStatus = z.infer<typeof SkillShareStatus>

/** recommended: ticked at first · other: can be ticked · excluded: cannot go to the team */
export const ShareGroup = z.enum(['recommended', 'other', 'excluded'])
export type ShareGroup = z.infer<typeof ShareGroup>

/**
 * The one line under a candidate (web copy welcome.skills.reason.<reason>):
 * - recommended: team_any (팀 누구나 쓸 만해요) · team_files (팀 파일을 써요) · with_file ({detail} 파일도 같이 넣어요) ·
 *   similar (비슷한 팀 스킬 '{detail}'가 있어요) · same_name (같은 이름의 팀 스킬이 있어요);
 * - other: personal (나만 쓰는 것 같아요) · dev (개발할 때만 써요) · personal_path (내 컴퓨터 파일을 읽어요 · 팀에선 안 될
 *   수 있어요) · command (명령어예요) · unjudged (no AI: no reason);
 * - excluded: secret (비밀 키가 들어 있어요 ({detail})) · scripts (스크립트가 있어야 돌아가요 · 트리나는 스크립트를 실행하지
 *   않아요) · plugin (플러그인에서 받은 스킬이에요 · 원래 플러그인으로 설치해요) · too_big (너무 커요) · not_skill (스킬
 *   형식이 아니에요).
 */
export const ShareReason = z.enum([
  'team_any', 'team_files', 'with_file', 'similar', 'same_name',
  'personal', 'dev', 'personal_path', 'command', 'unjudged',
  'secret', 'scripts', 'plugin', 'too_big', 'not_skill',
])
export type ShareReason = z.infer<typeof ShareReason>

export const ShareAction = z.enum(['add', 'merge', 'separate'])
export type ShareAction = z.infer<typeof ShareAction>

const TeamSkillRef = z.object({ path: z.string(), title: z.string() })

export const ShareCandidate = z.object({
  /** the name it is saved under (its folder): the sent name, made a valid skill name */
  name: z.string(),
  /** the name people read, made by the AI in the team's language; null without it */
  title: z.string().nullable(),
  /** the skill's own description (its header) */
  description: z.string(),
  origin: ShareOrigin,
  project: z.string().nullable(),
  group: ShareGroup,
  reason: ShareReason,
  /** with_file: the file going with it · similar: the team skill's title · secret: its kind · else null */
  detail: z.string().nullable(),
  /** it names a path on the sender's computer (shown even when the reason says something else) */
  personalPath: z.boolean(),
  /** the files that go (script files left out); empty for an excluded candidate */
  files: z.array(z.object({ path: z.string(), bytes: z.number().int().nonnegative() })),
  /** script files left out: the skill works without them */
  scriptsDropped: z.number().int().nonnegative(),
  /** a team skill of the same name: the default action is merging into it */
  sameName: TeamSkillRef.nullable(),
  /** a similar team skill the AI named: merging is offered */
  similar: TeamSkillRef.nullable(),
  /** the default action ("merge" when sameName or similar, else "add") */
  action: ShareAction,
  /** after [팀에 공유]: added (path), merge (the merge chat, a restricted turn that asks before it saves: chatId; path: the
   * team skill), later (a merge chosen while the owner's welcome steps were unfinished: it waits for their end, then one
   * merge chat for all of them and one Inbox notice; path: the team skill, chatId null until then), failed (error,
   * localized) */
  applied: z.object({ status: z.enum(['added', 'merge', 'later', 'failed']), path: z.string().nullable(), chatId: z.string().nullable(), error: z.string().nullable() }).nullable(),
})
export type ShareCandidate = z.infer<typeof ShareCandidate>

/** CLAUDE.md → one team rule: the lines kept (rewritten for the team, at most SKILL_SHARE_LIMITS.ruleChars), how many were
 * dropped (tooling, personal lines, paths); `path` once saved (skills/<일하는-방식>.md, a file without a header). */
export const ShareRule = z.object({ lines: z.number().int().nonnegative(), dropped: z.number().int().nonnegative(), text: z.string(), path: z.string().nullable() })
export type ShareRule = z.infer<typeof ShareRule>

/** A remote MCP server offered as a template; `templateId` once made, `error` when that failed (localized). */
export const ShareTool = z.object({ name: z.string(), url: z.string(), auth: z.enum(['bearer', 'header', 'oauth']), header: z.string().nullable(), templateId: z.string().nullable(), error: z.string().nullable() })
export type ShareTool = z.infer<typeof ShareTool>

export const SkillShare = z.object({
  id: z.string(),
  source: SkillShareSource,
  /** whose folder (shares from before: claude) */
  app: ShareApp,
  status: SkillShareStatus,
  where: z.string().nullable(),
  /** Claude Code: project folders it looked in */
  projects: z.number().int().nullable(),
  createdAt: IsoTime,
  /** the last change (judged, applied, dismissed): the welcome step shows a share applied since it opened as done */
  updatedAt: IsoTime,
  expiresAt: IsoTime,
  /** pending: the AI turn runs · done · none: no AI answers the person (nothing pre-ticked) · failed: it did not answer
   * usably (nothing pre-ticked) */
  ai: z.enum(['pending', 'done', 'none', 'failed']),
  candidates: z.array(ShareCandidate),
  rule: ShareRule.nullable(),
  tools: z.array(ShareTool),
  /** after [팀에 공유]: the skill the invite opens (the first recommended skill added, else the first added); null when
   * nothing was added */
  landing: z.string().nullable(),
  /** where it goes: one of the proposer's groups (its current name; null when the group is gone: nothing can be applied
   * then), or null / absent for the team */
  targetGroup: z.object({ id: z.string(), name: z.string().nullable() }).nullable().optional(),
  /** who proposed it (absent from older servers: the caller) */
  proposer: z.object({ id: z.string(), name: z.string() }).optional(),
  /** the caller proposed it (absent: true) */
  mine: z.boolean().optional(),
  /** the caller may apply or drop it: the proposer for the team, a member of the target group who may write its skills
   * folder for a group (absent: true) */
  canApply: z.boolean().optional(),
  /** the proposer's own open share only: the groups it may go to instead of the team (their groups whose skills
   * folder they may write), by name; [] or absent: the team only */
  targets: z.array(SkillGroupRef).optional(),
})
export type SkillShare = z.infer<typeof SkillShare>

/** PATCH /api/skill-shares/:id: move one's own open share to the team (null) or to one of one's groups, before anything
 * of it went in; the checks run again against that target's skills. */
export const SetSkillShareTarget = z.object({ group: z.string().min(1).max(100).nullable() }).strict()
export type SetSkillShareTarget = z.infer<typeof SetSkillShareTarget>

export const ApplySkillShare = z.object({
  /** the ticked candidates by name; `as`: a new name for "separate" (default: a free "<name>-2") */
  skills: z.array(z.object({ name: z.string().min(1).max(100), action: ShareAction, as: z.string().min(1).max(64).optional() }).strict()).max(SKILL_SHARE_LIMITS.skills),
  /** CLAUDE.md → the team rule */
  rule: z.boolean().optional(),
  /** names of the tools to offer as templates */
  tools: z.array(z.string().max(80)).max(SKILL_SHARE_LIMITS.tools).optional(),
}).strict()
export type ApplySkillShare = z.infer<typeof ApplySkillShare>

/** POST …/merge-chats/:id/start (docs/DECISIONS.md "W5"): `started` true when this call queued the merge turn; false
 * when it had started before (another window, a second open) or the person had already written in that chat. */
export const StartedSkillMerge = z.object({ started: z.boolean() })
export type StartedSkillMerge = z.infer<typeof StartedSkillMerge>

/** `scope`: mine (default: the caller's own) or review (the open proposals to the caller's groups that others made and
 * the caller may apply) */
export const ListSkillSharesQuery = z.object({ status: SkillShareStatus.optional(), source: SkillShareSource.optional(), scope: z.enum(['mine', 'review']).optional() })

export const SKILL_SHARES = {
  createSkillShare: endpoint({ method: 'POST', path: '/api/skill-shares', auth: 'admin', owner: 'B', stepUp: 'setup', body: CreateSkillShare, response: SkillShare, status: 201,
    summary: 'Bring my skills to the team or to one of my groups (owners and admins): the candidates from a picked .claude folder are staged outside the team files, checked (shape, secrets, scripts, plugin, size, personal paths, same name in the target) and judged by one AI turn without tools. Nothing reaches the team before apply.' }),
  listSkillShares: endpoint({ method: 'GET', path: '/api/skill-shares', auth: 'user', owner: 'B', query: ListSkillSharesQuery, response: z.object({ items: z.array(SkillShare) }),
    summary: 'The caller\'s own share proposals, newest first (a Claude Code proposal shows up here as soon as it arrives); scope=review: the open proposals to the caller\'s groups that they may apply.' }),
  getSkillShare: endpoint({ method: 'GET', path: '/api/skill-shares/:id', auth: 'user', owner: 'B', response: SkillShare,
    summary: 'One share proposal of the caller\'s own, or one to a group whose skills folder the caller may write: its candidates with their group and one-line reason, the CLAUDE.md team rule and the tools.' }),
  setSkillShareTarget: endpoint({ method: 'PATCH', path: '/api/skill-shares/:id', auth: 'admin', owner: 'B', stepUp: 'setup', body: SetSkillShareTarget, response: SkillShare,
    summary: 'Move one\'s own open share to the team or to one of one\'s groups before anything of it went in; the same-name checks run again against that target. The group\'s members who may write its skills folder are told.' }),
  applySkillShare: endpoint({ method: 'POST', path: '/api/skill-shares/:id/apply', auth: 'user', owner: 'B', body: ApplySkillShare, response: SkillShare,
    summary: 'Share the ticked skills with the team or the target group as the caller (their own save: folder rules, versions, the skill change log); a skill of the same name is merged through a chat with the confirmation card, the CLAUDE.md lines become a team rule and the tools connection templates (no key; the team only). Idempotent per skill.' }),
  stopSkillShareCheck: endpoint({ method: 'POST', path: '/api/skill-shares/:id/stop-check', auth: 'user', owner: 'B', response: SkillShare,
    summary: 'End the AI check of the caller\'s own share proposal now (Bring my skills stops waiting after 30 seconds): its turn is stopped and the share is ready with nothing recommended (ai failed), so it can be applied and no late answer ticks rows. A share no longer checking is returned as it is.' }),
  dismissSkillShare: endpoint({ method: 'POST', path: '/api/skill-shares/:id/dismiss', auth: 'user', owner: 'B', response: empty, status: 204,
    summary: 'Drop a share proposal of the caller\'s own, or one to a group whose skills folder the caller may write (나중에 하기): its staged files are deleted.' }),
  startSkillMerge: endpoint({ method: 'POST', path: '/api/skill-shares/merge-chats/:id/start', auth: 'admin', owner: 'B', stepUp: 'setup', response: StartedSkillMerge,
    summary: 'Start the merge in a merge chat of the caller\'s own that waits for them (`Chat.mergeWaiting`, made at the end of the welcome steps): its one restricted turn is queued now, while they look at it. Once per chat: a second call starts nothing.' }),
} as const
