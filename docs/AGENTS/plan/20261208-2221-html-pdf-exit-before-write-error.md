# HTML to PDF: a browser that dies early reports its exit code, not "the browser closed"

- Date (UTC): 2026-12-08 22:21
- Branch: `fix/html-pdf-exit-before-write-error`
- Status: in progress
- Where: `server/src/files/html-pdf.ts`. Why: a race drops merge-queue runs (tests/unit/html-pdf.test.ts "half a message and an exit") and hides why a real browser stopped
- Version impact: patch (a print that fails because the browser stopped now names its exit code and last stderr lines)

## Goal

When the browser exits before or while the server writes to it, the write fails first. `Cdp.send` then closed the
protocol with a bare "the browser closed", which ended the render before `proc.exited` reported "the browser stopped
(<code>): <stderr>". The test that crashes a fake browser with exit 3 sees either message, depending on timing.
A real Chrome that crashes at start (a missing library) hits the same path: the admin got the bare message.

## Scope

In: a failed write is handled like the end of the browser's output pipe: wait up to 1 s for the exit, then fail with
the exit's message (or "the browser closed its pipe"). Cdp gets a hook for it; without the hook it closes as before.
Out: other errors.

## Steps

1. `Cdp.onWriteFailed`; the render sets it to the same handler as the stdout end.
2. Run the html-pdf tests, the crash test many times in a loop.

## Decisions

none.

## Risks

A write failure while the browser lives (none known) now fails the print 1 s later, with the pipe message.

## Tests

`bun run typecheck`, `bun run check:prepush`, `bun test tests/unit/html-pdf.test.ts` (repeated).

## Result

