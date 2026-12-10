# Group chats: "@트리나" is the one way to ask Trina

- Status: done
- Where: shared (chat-send-route.ts), web (Composer, GroupChat, ChatMentionMenu, Chat page, i18n), server (the AI's app
  map only). Why: the owner (2026-12-10): in a group chat "@" calls Trina, like a bot in Slack, Teams or KakaoTalk.
- Version impact: patch: changes a feature of this cycle (3b) before its release; no API change.

## Goal

No switch: a group chat's message goes to the people unless it calls "@트리나" anywhere in it.

## Scope

In: the route rule; the switch, Tab and the remembered side go; a reply to Trina's answer puts "@트리나 " in the box;
"@" lists 트리나 first; a ✦ button inserts "@트리나"; the placeholder; "트리나에게 묻기" goes; a guest whose AI is off gets
no "@트리나" and no ✦ (the `fixed` path goes); the engine picker keeps its words at 390 again; 6 languages; the AI's
app map and its pins; e2e and unit tests; a decision and a changes file.

Out: the server API (unchanged); attachments on people messages (feat/people-message-attachments).

## Steps

1. shared/src/chat-send-route.ts: `callsAi`, `sendRoute` without the switch; tests/unit/chat-send-route.test.ts.
2. Web: Composer (`ComposerGroup.ai`, `callAi`, ✦, placeholder), GroupChat (`AiCallButton`; no `AddressSwitch`,
   `AskAiChip`, `useTick`), ChatMentionMenu (`ai`), Chat page (no side, no Ask chip; reply → `callAi`), lib/groupChat.
3. i18n: placeholder, placeholderPeople, callAi; noFilesToPeople reworded; the switch's and the chip's words go.
4. The AI's app map ("@<AI>" instead of the switch), its labels, the engine prompt pins.
5. Tests: web unit, group-chat e2e, chat-threads e2e, ai-app-map.
6. Docs: docs/decisions/20261210-group-chat-at-only.md, the two decisions it changes, changes/group-chat-at-only.md,
   the 3b note.

## Decisions

- "트리나에게 묻기" is removed: 답장 on my own message with "@트리나" does the same in one step (decision file).

## Result

- Done as above. The ✦ sits where the switch was; the engine picker shows its words at 390 again.
- Review of #1342: her name in all 6 languages (`AI_CALL_NAMES`), Korean particles and honorifics, no call in code or
  a quote or an address, the cue "✦ 트리나가 답해요", the reply chip's "답장" without the call, a guest's "can't call"
  hint and no no-AI band in a group chat, "✦ 트리나" on a computer.
