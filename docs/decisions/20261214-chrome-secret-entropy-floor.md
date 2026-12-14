# A key with a known prefix is recorded from 2.2 bits per character, not 2.8

- Date: 2026-12-14
- Status: accepted
- Supersedes: none (adjusts the floor of [the secret-taint guard](../AGENTS/plan/20261206-0832-chrome-secret-taint-guard.md))
- Branch: fix/chrome-secret-entropy-floor
- Plan: [20261214-1248-chrome-secret-entropy-floor](../AGENTS/plan/20261214-1248-chrome-secret-entropy-floor.md)

- **Ask:** the merge queue of #1495 (2026-12-14) failed on "every random hex key of the probe shape is found": one of
  3,000 random `nmb_live_<32 hex>` keys was not recorded. 32 random hex characters measure under 2.8 bits per character
  about 3.5 times in a million (2,000,000 draws: 7, lowest 2.45), so the guard missed real keys that rarely, and the
  test failed about one run in a hundred.
- **Rule:** after a known prefix (the KNOWN shapes, and `<word>_<live|test|prod|secret|sk|pat|key|token|api|tok>_…`)
  the random part needs `PREFIXED_FLOOR` = 2.2 bits per character, with letters and digits mixed and 16+ characters as
  before. The prefix already says it is a key; 2.2 still refuses a run of one letter. The bare `<word>_<32+>` shape
  keeps 3.4 and mixed case, labeled values keep 3.2: they have no prefix to vouch for them.
- **Cost:** a value after such a prefix that is mixed but repetitive (2.2 to 2.8) is now recorded; a later send of it
  to another site stops and asks, the guard's existing path.
