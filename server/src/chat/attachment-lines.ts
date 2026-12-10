// The lines that name a message's files to the AI (a message to it: chat/turn.ts composeMessage; a people message it
// reads: chat/people-messages.ts peopleForPrompt). Names and places only, never the contents: the AI opens a file with
// its own file tools, as the person it answers. An attachment blanked for that person (someone else's upload of their
// own folder, a chat file they may not open) is left out; a team file they can no longer open is one plain line.
import { chatFilePath } from '@mycel/shared/places'
import type { Attachment } from '@mycel/shared/api'

/** The files the AI may be told of (a blanked one says nothing). */
export const promptAttachments = (atts: readonly Attachment[]): Attachment[] => atts.filter((a) => a.source === 'team' || !a.unavailable)

/** One line per file ("- …"), joined by new lines; empty when none. */
export function attachmentLines(atts: readonly Attachment[]): string {
  // a file kept with a chat shared with people (chat/chat-files.ts) is in no team folder: its chat place path
  // (chat:files/<id>/<name>, shared/src/places.ts) is what read takes; a personal chat's upload (users/<id>/.attachments)
  // and a team file stay team paths (their own readers, never the chat's)
  return promptAttachments(atts).map((a) => (a.source === 'chat' ? `- a file sent in this chat: "${a.name.replace(/[\r\n"<>]+/g, ' ').slice(0, 200)}" (${a.mime}, ${a.size} bytes; path ${chatFilePath(a.id, a.name)}: read, list and grep take it; file_id=${a.id})`
    : a.source !== 'team' ? `- ${a.path} (${a.name}, ${a.mime}, ${a.size} bytes)`
    : a.unavailable ? '- (a file from the team folder that is no longer available: it was deleted or the user can no longer open it)'
    : `- ${a.path} (${a.name}, ${a.mime}, ${a.size} bytes; from the team folder${a.changed ? '; it changed after the user attached it, this is the current version' : ''}${a.moved ? '; it was moved or renamed after the user attached it, this is where it is now' : ''})`)).join('\n')
}
