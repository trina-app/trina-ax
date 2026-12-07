# Steer spike on the pinned Claude Code 2.1.333 (gate evidence for PR 4)

The hard gate of [the plan](../../plan/20261207-0147-background-work-and-steer.md) (D3, PR 4): does Claude Code 2.1.333
take a `priority: "next"` user line written into stdin during a turn (`-p --input-format stream-json --output-format
stream-json --replay-user-messages`), deliver it mid-turn and replay it, with no other change? Each run's script is
here (`bun <script> <claude 2.1.333> <workdir>`, model haiku), with its event stream. The streams are cut to what the
gate reads: the init event's tool and version fields, user and assistant lines, stream events and results. Hook and
status lines, the operator's own plugins and every local path are taken out (paths read `<workdir>` and `~`).

| Run | Script | Flags | What it shows |
| --- | --- | --- | --- |
| `tool-boundary-bash/` | `spike-bash.ts` | Bash allowed, no lock flags | A line written during each of two tool calls arrives as a replayed user line (`isReplay: true`) right after that tool's result, before the next model request; one turn, one `result`; both lines reached the model (the reply ends "PINEAPPLE MANGO"). |
| `tool-boundary-read/` | `spike-read-locked.ts` | Trina's lock flags: `--setting-sources '' --restricted --disable-slash-commands --permission-mode dontAsk`, Read only | The same, twice in a row, under the lock flags (the reply ends "MANGO": the later of two asks for its last word). |
| `second-result/` | `spike-second-result.ts` | lock flags, no tools, `--include-partial-messages` | A line written while the model writes its final text is not dropped: the turn ends (`result` 1), then the line is replayed and runs as a second turn of the same process (`result` 2). The second result's `usage` is that turn's, while its `modelUsage` and `total_cost_usd` are the whole process's (the server counts only what they add). A second `system/init` comes with it. |
| `error-then-line/` | `spike-error-then-line.ts` | lock flags, Read, `--max-turns 1` | A line written during a tool call of a run that then ends with an error result (`error_max_turns`) still runs next: replayed, a second, successful result. |

In every run the turn's own first message is replayed too (the first `isReplay` line); stdin stays open until the
caller closes it, and the process exits only then.

Result: **passed** (2026-12-07). Chat launches use stream-json input when the launcher takes input lines
([docs/decisions/20261207-steer-running-answer.md](../../../decisions/20261207-steer-running-answer.md)). A Claude Code
version bump reruns these scripts and `tests/unit/steer-parts.test.ts` (which reads these streams).
