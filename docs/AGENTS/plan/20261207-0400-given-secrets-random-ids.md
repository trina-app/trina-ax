# A random id is not taken for a secret by "pin-", "otp-" or "2fa-" inside it

- Date (UTC): 2026-12-07 04:00
- Branch: `fix/given-secrets-random-ids`
- Status: in progress
- Where: server (chat/typed-secrets.ts), tests/unit/browser-like-claude.test.ts
- Version impact: patch, a bug fix in secret hiding with no new feature

## Goal

CI run 47746633186 (unit tests 3/6) failed once on "ids, hashes and generated runs without a secret word are never
taken (random sample)": `givenSecrets` returned `-bp-IOA4_ULzZsQbo8GkL`, the tail of a random base64url id.

Cause: STRONG_WORD ("pin", "otp", "2fa", "mfa", "pwd") matches at the start of a generated run whose first characters
spell the word (`OTP-8puL_wPY0SMKq4GdRnwZ`, reproduced with seed 1 at 200000 samples). The lookahead allows `-`, so the
rest of the run counted as the value after a secret word.

## Scope

In: a word that starts a run of 16+ letters, digits, `-` and `_` and is followed by `-` or `_` is part of the run, not a
word naming a secret. `pin: 4821`, `password: x` and short `pin-1234` stay caught. The random test uses a seeded
generator (seed printed on failure, `SEED` and `N` env to replay or enlarge) and skips runs that are key-shaped on their
own (`sk-`, `eyJ`), which are keys by design. The CI string is a fixed case.
Out: changing which words count.
