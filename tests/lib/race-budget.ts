// Loop condition for the link-swap race tests (files-toctou-race, files-search-race). A fixed time or a fixed count
// of uses is flaky: a busy CI runner got 16 uses where a quick one gets hundreds. So the race keeps going for at least
// `minMs` (the longer it runs, the more windows it covers), and past that until every outcome counter reached its
// minimum, and stops at `maxMs` at the latest. The test then asserts the minimums: a race that never ran (for example
// the flipper did not start) still fails, after the budget, but a slow runner does not.
export function raceBudget(opts: { minMs?: number, maxMs?: number } = {}) {
  const start = Date.now()
  const minMs = opts.minMs ?? 6000
  const maxMs = opts.maxMs ?? 40_000
  return {
    /** true while the race should go on; `reached` = every outcome counter is at its minimum */
    keepGoing(reached: boolean): boolean {
      const t = Date.now() - start
      return t < minMs || (!reached && t < maxMs)
    },
  }
}
