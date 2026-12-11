# Comments under answers: QA polish of option D step 1 (#1371)

- Date (UTC): 2026-12-11 00:00
- Branch: `fix/comments-polish`
- Status: done
- Where: web/src/components/chat (Comments.tsx, Messages.tsx), web/src/pages/Chat.tsx, web/src/lib/groupChat.ts,
  web/src/i18n. Why: the web side of comments under Trina's answers (docs/decisions/20261211-comments-under-answers.md)
- Version impact: patch: fixes how comments, their previews and the shared chat's header look; no new feature, setting
  or API field

## Goal

QA walked step 1 of option D (PR #1371) and found seven rough edges against the approved mockup (proto-d).

## Scope

In:
1. A phone: someone else's shared chat had "~님이 공유" as a second header line, which ran into the first message (dark,
   390). The phone drops the line; the header is one 48px bar and its people icon opens who sees it, whose list says who
   started the chat. A computer keeps it after the title.
2. "이 채팅의 댓글" (and the chat's own comments card) previews: a leftover "@트리나" of a migrated comment (also glued to
   the next word or "@name") taken out, "@name" shown as a name, "사진을 보냈어요" / "파일 N개를 보냈어요" for a file sent
   alone (lib/groupChat.ts commentPreview). Read time only: stored data stays as it is.
3. "댓글로 남기기" goes under the answer whose comments are open (the chat's own when those are), else the newest
   answer; its toast has "보기", which opens that answer's comments.
4. Words: the hint is the mockup's one button "댓글로 남길까요?"; the phone's long-press sheet reads 댓글 달기 · 복사 ·
   다시 만들기. All six languages.
5. "댓글 달기" on a computer: quiet grey text, always in sight, beside "댓글 N개" or alone under an answer with none.
6. The comment panel's head: the answer's first words through quotePlain (no "B안 으로").
7. The faces under an answer: people's photos (useFaceOf), not their initials.

Out: the server, the comment panel's header beyond its first line (#1368's builder works there).

## Tests

- web unit: test/unit/comments-under-answers.test.tsx (previews, quotePlain, 댓글 달기 always there, photo faces, hint).
- e2e: group-chat.spec.ts (sheet words, hint target and toast, previews), shared-chat-header-sharer.spec.ts (phone bar).

## Result

Done as scoped. Review: the hint never targets a withheld answer; on a phone every shared chat's people mark opens who
sees it (a project chat its members); the phone-only `line` / `compact` props are gone; an answer this window has not
read is labelled "트리나의 답" in "이 채팅의 댓글".
