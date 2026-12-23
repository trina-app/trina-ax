// The tools the local MCP server lists (docs/decisions/20261201-chrome-standalone-local-mcp.md): the browser tools of
// <app> in Chrome with their shared names and inputs (server/src/realtime/browser-tools.ts, the ones the team's MCP
// offers, plus scripts and network bodies: the AI app runs on this computer already), each with `profile`, and the
// profile tools. Every description starts with "<app> in Chrome:" so a model that also has another browser extension's
// tools does not mix them.
import { PRODUCT } from '../../../shared/src/product'
import { PANE_TOOLS } from '../../../server/src/realtime/browser-tools'
import { HISTORY_DESCRIPTION, HISTORY_INPUT_SCHEMA, HISTORY_TOOL } from '../../../server/src/chrome/history'
import { SKILL_SAFETY, SKILL_WHEN } from './skill-text'
import { CHROME_LOCAL_UPLOAD_MAX_FILES, CHROME_UPLOAD_MAX_BYTES } from '../../../shared/src/chrome-local'
import { TASK_TEXT } from './skill-text'

export const EXT = `${PRODUCT.displayName} in Chrome`
export const LIST_PROFILES = 'list_browser_profiles'
export const CONNECT_PROFILE = 'connect_browser_profile'
export const CONNECT_ALL = 'connect_all_browser_profiles'
export { HISTORY_TOOL }
export const FILE_UPLOAD = 'file_upload'
/** not here: the desktop pane's preview; file_upload is its own below (files of this computer, not team files) */
const LEFT_OUT = new Set(['preview_start', FILE_UPLOAD])

const SAFETY = SKILL_SAFETY
const PROFILE_PROP = { type: 'string', maxLength: 200, description: 'Which of the user\'s browser profiles: its name, account email or id (list_browser_profiles). Omit: the profile this session used last, or the only one connected. Use exactly the one the user named (or the one this task already uses) for every step, never another on your own.' }
/** a task of its own for each agent working at once over this session (docs/decisions/20261223-chrome-runs-per-task.md) */
const TASK_PROP = { type: 'string', maxLength: 40, description: TASK_TEXT }
const describe = (d: string) => d.replace(/the Browser pane|the browser pane/g, 'the browser').replace(/Browser pane/g, 'browser')

export interface ToolDef { name: string; description: string; inputSchema: Record<string, unknown>; annotations?: Record<string, unknown> }

export const BROWSER_TOOLS: ToolDef[] = PANE_TOOLS.filter((t) => !LEFT_OUT.has(t.name)).map((t) => {
  const schema = t.inputSchema as { type: string; properties?: Record<string, unknown>; required?: string[] }
  return {
    name: t.name,
    description: `${EXT}: ${describe(t.description)} ${SAFETY}`,
    inputSchema: { ...schema, properties: { ...(schema.properties ?? {}), profile: PROFILE_PROP, task: TASK_PROP } },
    annotations: { readOnlyHint: ['read_page', 'find', 'get_page_text', 'read_console_messages', 'read_network_requests', 'tabs_context'].includes(t.name), destructiveHint: false, openWorldHint: true },
  }
})

/** file_upload of the person's own files (docs/decisions/20261209-chrome-local-file-upload.md): the team tool's ref,
 * coordinate, how and tabId, with paths of this computer instead of team files */
const teamUpload = PANE_TOOLS.find((t) => t.name === FILE_UPLOAD)!.inputSchema as { properties: Record<string, unknown> }
const { files: _teamFiles, ...uploadProps } = teamUpload.properties
export const FILE_UPLOAD_TOOL: ToolDef = {
  name: FILE_UPLOAD,
  description: `${EXT}: attach files from this computer to the page, as if the user picked them (a web mail's attachment, a form's file field). Give \`paths\` (the full path of each file, e.g. "~/Downloads/quote.pdf") and ref (or coordinate) of the file field, or of the button or area that opens the file picker ("Attach", "Add file"); the files go into the field behind it, else into the picker its click opens, else they are dropped there. Never click a file picker yourself. Only regular files, at most ${CHROME_LOCAL_UPLOAD_MAX_FILES} files and ${CHROME_UPLOAD_MAX_BYTES / 1024 / 1024} MB together in one call. Attach only files the user asked for or clearly meant. Take a screenshot afterwards; the page's own button sends, and sending still needs the user's OK. Not in browser_batch. ${SAFETY}`,
  inputSchema: {
    type: 'object',
    properties: {
      ...uploadProps,
      paths: { type: 'array', minItems: 1, maxItems: CHROME_LOCAL_UPLOAD_MAX_FILES, items: { type: 'string', maxLength: 4096 }, description: 'Absolute paths of the files on this computer ("~/" is the user\'s home), in this order.' },
      profile: PROFILE_PROP,
      task: TASK_PROP,
    },
    required: ['paths'],
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
}
BROWSER_TOOLS.push(FILE_UPLOAD_TOOL)
export const BROWSER_TOOL_NAMES = new Set(BROWSER_TOOLS.map((t) => t.name))

export const TOOLS: ToolDef[] = [
  {
    name: LIST_PROFILES,
    description: `${EXT}: list the user's browser profiles on this computer (Chrome, Edge, Brave): "connected" ones (the browser tools can use them now) and the others, with whether the ${EXT} extension is installed there. Pass a connected profile's name as \`profile\` to the browser tools; connect others with ${CONNECT_PROFILE} or ${CONNECT_ALL}.`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: CONNECT_PROFILE,
    description: `${EXT}: connect one of the user's browser profiles so the browser tools can use it. Give \`profile\` (a name, account or id from ${LIST_PROFILES}). A profile with the extension connects with no click; without it, its store page opens in that profile and the user presses Add to Chrome once (it connects right after). Waits up to about 50 seconds and says what happened; tell the user any step it names.`,
    inputSchema: { type: 'object', properties: { profile: { type: 'string', maxLength: 200, description: 'A name, account email or id (like "chrome/Profile 2") from list_browser_profiles.' } }, required: ['profile'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: CONNECT_ALL,
    description: `${EXT}: connect every browser profile of the user on this computer at once (Chrome, Edge, Brave). Profiles with the extension connect with no click; for each one without it, its store page opens in that profile (one Add to Chrome click there; it connects right after). \`skip\`: profiles to leave alone (names, accounts or ids). Waits up to about 50 seconds and returns the checklist; tell the user which profiles need their click.`,
    inputSchema: { type: 'object', properties: { skip: { type: 'array', items: { type: 'string', maxLength: 200 }, maxItems: 100, description: 'Profiles to leave alone.' } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  { name: HISTORY_TOOL, description: `${EXT}: ${HISTORY_DESCRIPTION}`, inputSchema: HISTORY_INPUT_SCHEMA, annotations: { readOnlyHint: true, openWorldHint: false } },
  ...BROWSER_TOOLS,
]

/** The guide in the MCP initialize answer: the skill's "when" and safety lines (skill-text.ts), for the Claude app and any
 * client that reads no skills */
export const INSTRUCTIONS = `${SKILL_WHEN} ${EXT}: these tools act in the user's own Chrome, Edge or Brave profiles on this computer, signed in as them (list_browser_profiles). Pass \`profile\` when the step needs a certain account. No profile connected yet, or the task needs another one: ${CONNECT_PROFILE} or ${CONNECT_ALL} connect them from here. ${SAFETY} Each session works in its own background window and tab group; the user can stop it in the extension. Several agents at once in one session (sub-agents, parallel tasks): each passes its own \`task\` on every browser call, so each works in its own window and tabs and none moves another's pages.`
