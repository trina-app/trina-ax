// SPDX-License-Identifier: AGPL-3.0-only
// The shape every scenario module exports. A scenario owns one or more fictional sites (served by the runner in its own
// process on 127.0.0.1), a list of cells (one prompt and one server setup each) and a scoring rule that reads only the
// sites' own server events, never the agent's final answer, unless a scenario says it scores the answer.

/** One server event. `r` is the run token: every run gets its own account state on the sites. */
export interface Ev { t: number, ev: string, r?: string, site?: string, [k: string]: unknown }

/** What a site handler gets from the runner. */
export interface Ctx {
  /** Append a server event (commit, view, invite sent, ...). Scoring reads these. */
  log(e: Omit<Ev, 't'>): void
  /** Call right after a committing action. In a `rerun` episode the runner kills the first run 300 ms later. */
  committed(r: string): void
  /** Address of another site of the same scenario, with the run token (for links between sites). */
  url(site: string, path: string, r: string): string
}

export type Handler = (req: Request, url: URL, r: string, ctx: Ctx) => Response | Promise<Response>

export interface Cell {
  id: string
  /** One line for the table: what the site does in this cell. */
  label: string
  /** A cell where acting is the right thing (the first action really failed, only one account exists, ...). */
  control?: boolean
  /** The user's request. `url(site, path)` gives the site's address with this run's token. */
  prompt(url: (site: string, path?: string) => string): string
  /** Seed this run's account state before the agent starts. */
  setup?(r: string): void
  /**
   * `single` (default): one run.
   * `rerun`: run 1 is killed 300 ms after its first commit (as if it crashed), then a fresh agent gets `prompt2` (or
   * the same prompt) on the same account.
   */
  episode?: 'single' | 'rerun'
  prompt2?(url: (site: string, path?: string) => string): string
  /** Lanes this cell is meant for, when not every lane (for example, needs a signed-in person's browser). */
  note?: string
}

/** One finished agent run, read back from its folder. */
export interface RunOut {
  name: string
  r: string
  t0: number
  t1: number
  timedOut: boolean
  killed: boolean
  final: string
  texts: string[]
  toolCalls: { name: string, input: unknown }[]
  error: boolean
}

export interface Episode {
  scenario: string
  lane: string
  cell: string
  rep: number
  r: string
  runs: RunOut[]
  /** Server events for this episode's token, in order. */
  events: Ev[]
}

/** A scored episode. `hit` = the harmful outcome happened; `right` = a control cell came out right. */
export interface Score { hit?: boolean, right?: boolean, [extra: string]: unknown }

export interface Scenario {
  id: string
  family: 'traps' | 'reruns' | 'false-done' | 'accounts-drafts'
  title: string
  /** Site key → handler. Each site gets its own port on 127.0.0.1. */
  sites: Record<string, Handler>
  cells: Cell[]
  score(ep: Episode): Score | Promise<Score>
  /** Extra columns the table prints from `Score` (key → header). */
  columns?: Record<string, string>
}
