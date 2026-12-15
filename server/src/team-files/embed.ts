// Team files inside an HTML file's preview (web/src/lib/frame-files.ts): the preview fetches each image or clip the
// page names with the viewer's own permissions, as `GET /api/files/download?path=<file>&embedIn=<page>`. The page's
// scripts run in the sandbox frame and can read what is inlined, and a frame that runs scripts can still make the
// browser open a connection to a host name it chose (WebKit's link hints, Chrome's speculative navigation:
// web/src/lib/artifacts.ts frameRunsScripts) — a name that can carry data. So a page may only get files that everyone
// who can read the page can read already: a script in a page of a shared folder never sees a restricted file that only
// the person looking at it may open. users/<id>/ follows the same rule (a page there is that person's only, unless it
// is inside a folder they share: then its people read the page too, files/share-readers.ts).
import type { Database } from 'bun:sqlite'
import { atLeast, loadPrincipal, type Principal, type RuleSet } from '../policy/access'
import { readerCheck } from '../files/share-readers'

/** the active accounts as principals (embedNarrowerFor; artifacts/sheet-reseal.ts loads them once a run) */
export function activePeople(db: Database): Principal[] {
  const ids = db.query("SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL").all() as { id: string }[]
  return ids.map((r) => loadPrincipal(db, r.id)).filter((p): p is Principal => !!p)
}

/** Can someone read the page (`pageSegs`, actual names) who cannot read the file (`fileSegs`)? */
export function embedNarrower(db: Database, rules: RuleSet, pageSegs: readonly string[], fileSegs: readonly string[]): boolean {
  return embedNarrowerFor(db, rules, pageSegs)(fileSegs)
}

/** embedNarrower for many files of one page: the people and the reader check are loaded once, the page's readers found
 * once, and each file then asks only whether one of them cannot read it (an artifact's thumbnail checks every picture
 * it draws: artifacts/thumb.ts). Use it within one request: the people and the rules are as they were when it was made. */
export function embedNarrowerFor(db: Database, rules: RuleSet, pageSegs: readonly string[], also: ReadonlySet<string> = new Set(), file: { unpaused?: boolean; also?: (fileSegs: readonly string[]) => ReadonlySet<string>; /** the active people, loaded once by a caller that asks for many pages (artifacts/sheet-reseal.ts) */ people?: readonly Principal[] } = {}): (fileSegs: readonly string[], o?: { noFolderShares?: boolean }) => boolean {
  const reads = readerCheck(db, rules)
  // `also`: people the page's own file share lets in besides (a dashboard bound to a sheet: artifacts/sheet-bind.ts)
  const readers = (file.people ?? activePeople(db)).filter((p) => reads(p, pageSegs) || also.has(p.id))
  // `file`: on the file's side, a paused folder share lets nobody in (`unpaused`: it opens nothing now), and `also` adds
  // the people the file's own share lets in (a sheet behind a dashboard)
  const fileReads = file.unpaused ? readerCheck(db, rules, { unpaused: true }) : reads
  // `noFolderShares`: a folder share above the file would not open it now (its checks fail): the folder rules alone
  const rulesOnly = (p: Principal, segs: readonly string[]) => atLeast(rules.access(p, segs as string[]), 'read')
  return (fileSegs, o) => { const more = file.also?.(fileSegs); const r = o?.noFolderShares ? rulesOnly : fileReads; return readers.some((p) => !r(p, fileSegs) && !more?.has(p.id)) }
}

/** embedNarrowerFor with the whole team as the page's readers: can some active member (never a guest: guests use no
 * team template) not read the file? A team template's sample picture stays only when this says no
 * (artifacts/team-templates.ts), since everyone in the team who may use the template sees it. */
export function teamNarrowerFor(db: Database, rules: RuleSet): (fileSegs: readonly string[]) => boolean {
  const reads = readerCheck(db, rules)
  const readers = activePeople(db).filter((p) => p.role !== 'guest')
  return (fileSegs) => readers.some((p) => !reads(p, fileSegs))
}
