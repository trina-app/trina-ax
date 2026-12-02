# Flaky random-sample test: generated strings that start like a key

Status: done
Version impact: none (test only; the finder does not change)

## Goal

`tests/unit/browser-like-claude.test.ts` "ids, hashes and generated runs ... (random sample)" fails about 0.7% of runs
(it knocked a merge-queue run out on 2026-12-02): a random base64url string starts with `eyJ` and the secret finder
reports it as a JWT.

## Decision

The finder is right. `shared/src/secrets.ts` says the jwt pattern finds "a JWT, or the start of one (the header is
base64 of '{"')", and the whole finder "errs towards finding: a find only hides text". A pasted half token must be
hidden, so requiring two dots would reopen a leak. The generator is wrong: it can produce a key-shaped start.

## Changes

- The sample generator rejects and redraws any generated run that starts like a key, with one list of every prefix the
  finder treats as a key (sk-, rk_/pk_, gh?_, github_pat_, glpat-, xox?-, AKIA/ASIA, AIza, aipm_, npm_, hf_, eyJ,
  Bearer, Basic, -----BEGIN), not only eyJ.
- The same draw also rejects a secret word set off by "_" or "-" ("Otp_y3j…": the finder's STRONG_WORD list; found when
  the first loop still failed 6 of 200), and a key prefix after a "-" or "_" inside the run ("nzujX-eyJ…"). A probe of
  2.5 million draws then found no other class. The finder is right here too: "otp-482913" typed by a person is a secret.
- The sample is deterministic: a seeded RNG (mulberry32). The seed is `SECRET_SAMPLE_SEED` or a fresh one, and it is in
  the failure output so a failure can be replayed.
- A new test pins the intent: a bare `eyJ…` with no dots is a find.

## Check

Run the file 200 times; `bun run typecheck`; `bun run check:prepush`.
