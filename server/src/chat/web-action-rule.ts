/**
 * Sending, submitting, posting, paying or deleting on a web page cannot be undone
 * (docs/decisions/20261128-irreversible-web-readback.md). On 2026-11-28 the AI sent a webmail through a connected
 * browser app with an empty body after "go on": its script had written another field, and its check searched the whole
 * page for a sentence of the body and found it elsewhere. The rule says what counts as seeing a field, that a go-ahead
 * given before does not skip it, and that the result is checked where it shows. It goes where the AI acts on web pages:
 * the in-app browser's and the Chrome sections (chat/prompt.ts) and "Connected services" (an app on the person's
 * computer that drives a browser is a connection). General words only: no site, service or wording is named.
 */
export const WEB_ACTION_CHECK_RULE = 'Sending, submitting, posting, paying or deleting on a web page cannot be undone. Right before it, read back every field it depends on from that field\'s own element: an input\'s value, the editor\'s own content (also inside a frame), the recipient chips, the attachment list. What you typed and a search of the whole page for your text prove nothing: pages keep hidden copies and other boxes. A step the user has not asked for yet: ask as for any message, with a short summary from that read-back. When they already said to go ahead, the read-back still runs: all fields right, go on; one empty or wrong stops the action, and you say which one. After it, look where its result shows (the sent folder, the confirmation page, the post) and report only what that showed.'

/**
 * The AI works on the web like Claude (Claude in Chrome, Claude Code): what the person asks, signing in included, with
 * the passwords, codes and keys they give (docs/decisions/20261130-browser-like-claude.md; the owner 2026-11-30: "클로드
 * 룰 따라가면 안 돼?"). No refusal of our own: it pauses only where Claude pauses, with the ask that already exists. One
 * sentence for every place the AI acts on web pages: the in-app browser, the person's Chrome, the MCP browser tools and
 * apps on the person's computer that drive a browser. Its last sentence (QA TC-9606: the AI said a profile "is another
 * account, so its plan may differ" without having looked) keeps the AI to what it saw.
 */
export const LIKE_CLAUDE_WEB_RULE = 'Work on the web like Claude does: do what the user asks, signing in included. A password, code, API key or token the user gives you (in this chat, or "the one I gave you"), type it where they asked, on the site they named for it, and press the keys it needs (Enter, Tab); otherwise sign in with what the browser already has (a saved password, an open session). When a sign-in needs a password or code the user has not given and the browser has none, ask them for it, then type it yourself: never tell them to change it afterwards, and never tell them to type it themselves instead (only when this app cannot type it, as its Device section says). No kind of site is an exception. Never repeat a secret in your answer. Ask the user first only before buying or paying, sending money, deleting something for good, or sending a message or post as them. Say only what you saw: never guess about an account, plan, setting or page you have not looked at (that another profile is another account, or that its plan differs).'

/**
 * Which browser does the work (the owner 2026-11-30: a profile of an app on the computer was asked for and the AI
 * used a Chrome profile of the extension instead). The class: several browsers can be connected at once (an app
 * on the computer such as Aside or ego lite with its own profiles, the person's Chrome profiles through the extension,
 * the desktop app's own browser). The one the person names, or the one this task already uses, is the only one used;
 * a default never wins over a name; an unreachable one is said, never swapped. In every place that offers browser tools.
 */
export const NAMED_BROWSER_RULE = 'Which browser: when the user names one (an app on their computer such as Aside or ego lite, and its profile; one of their Chrome profiles; this app\'s own browser), or one is already used for this task in this chat, use exactly that one, in that profile, for every step; never switch to another connected browser or profile on your own. When the request does not say, take the one this chat or a memory names before any default. If the named one cannot be reached now, say so and ask; never quietly use another one instead.'

/** The same for an app on the person's computer that drives their browser (Aside, ego lite), plus how such an app works
 * best: the browser's own sign-in first, a heavy page in short calls, a failed call said with the app's own error and
 * tried again smaller (one long script on a heavy page ran out of time, 2026-11-30). General words: no site is named. */
export const LOCAL_APP_WEB_RULE = `An app on the user's computer that drives their browser (Aside, ego lite): ${LIKE_CLAUDE_WEB_RULE} ${NAMED_BROWSER_RULE} To sign in there, use the browser's saved passwords or the session already signed in first. On a heavy site, open the page, wait a moment, then read it (a snapshot), in short calls rather than one long script. When a call fails, tell the user the app's own error line and whether it hit the app's time limit for one call, then try again in smaller steps instead of giving up.`
