// What of the page in front goes with a side panel message (no Chrome API here: the panel page and the tests import it).

/** Nothing for a page the AI never uses (the team's own, a browser page; QA TC-9608: the team's page went with the first
 * message unasked), else the page. */
export function pageToAttach<P extends { blocked?: true }>(p: P | null | undefined): P | null {
  return p && !p.blocked ? p : null
}
