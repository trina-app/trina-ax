# Android share-in: the text that comes with a picture

- Date (UTC): 2026-12-14 17:03
- Branch: `fix/share-in-image-text`
- Status: in progress
- Where: mobile/. Why: on Android a share of a picture with a text or link (`ACTION_SEND` with `EXTRA_STREAM` and
  `EXTRA_TEXT`, or `ACTION_SEND_MULTIPLE` with both) arrived as the picture only. Real apps send this shape: Chrome's
  Web Share (`navigator.share({ files, text })`), Chrome's image share with its link, news and messenger apps.
- Version impact: patch (phone app): a share sheet fix in native code; needs the next store build. Server and desktop
  versions unchanged.

## Goal

The shared text or link goes with the files, as the message (docs/decisions/20261214-share-in-one-tap.md), on Android
as on the iPhone.

## Scope

In: `mobile/modules/share-name` (Android), `mobile/src/share-in.ts`, `mobile/src/share-in-io.ts`, unit test,
changes/ note.
Out: `EXTRA_SUBJECT` (a text-only share does not read it either), the iPhone (its extension keeps every attachment:
a text item next to a picture already arrives), the web sheet (it already sends `text` with the files).

## Steps

1. Root cause: expo-sharing 58.0.20 `SimpleShareIntentDataParser.kt` reads `EXTRA_TEXT` only when the type is
   `text/plain`; for any other type it reads only `EXTRA_STREAM`, and `SEND_MULTIPLE` never reads `EXTRA_TEXT`.
2. ShareName gets `sharedText()`: `EXTRA_TEXT` of the share intent expo-sharing holds (`SharingSingleton.intent`, by
   reflection: expo-sharing comes prebuilt as an AAR, not a Gradle project to depend on; a consumer ProGuard rule keeps it
   through the minified release build),
   for every share expo-sharing does not already read the text of (anything but `SEND` of `text/plain`); a String,
   a CharSequence or a list of them.
3. `share-in.ts` `withSharedText(items, text)`: adds it as a text payload unless the same text is already there.
   `share-in-io.ts` payloads() uses it (a build without the function: unchanged).
4. Unit test; changes/ fragment.

## Decisions

none

## Risks

A share whose text repeats what expo-sharing gave: deduplicated. Builds without the native function: the old behaviour.

## Tests

- `tests/unit/mobile-share-in.test.ts`: a picture with a text gives both; the same text is not doubled; the Kotlin
  reads `EXTRA_TEXT` for non-text/plain and SEND_MULTIPLE.

## Result
