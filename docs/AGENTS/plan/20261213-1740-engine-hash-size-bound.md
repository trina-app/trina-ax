# Engine checks: compare the size before hashing, and never read more than the pinned size

- Date (UTC): 2026-12-13 17:40
- Branch: `fix/engine-hash-size-bound`
- Status: done (PR open)
- Where: native/cmd/mycel-ctl (engines.go). Why: a denial of service on root's update found in review (since #1475).
- Version impact: patch: a security fix in `mycel-ctl update`'s engine checks; nothing new to do, nothing removed.

## Goal

`engineFileSum` hashes a whole file in `app/engines/<name>/...` before anything compares its size with the lock.
`app/engines` belongs to the server account, so that account can put a huge sparse file at `current/<name>`,
`<sha12>/<name>` or the staged folder's program: 16 TiB takes hours per hash (8 GiB measured at 7.6 s), several
hashes a run, all under `root/.update.lock`. Every update, security updates included, stalls.

## Scope

- In: `native/cmd/mycel-ctl/engines.go` (`engineFileSum` and its callers; the size check before the hash of root's own
  fetched file), its tests.
- Out: `tidyStaged`'s listing (in #1479, not on dev when this branch was made; a follow-up if wanted), `bundle.HashFile`
  of root's own files in update.go (root-owned folders).

## Steps

1. `engineFileSum(nfd, sub, name, size)`: fstat the opened fd; not a regular file or another size -> "" before any
   byte is read. Then hash at most size+1 bytes (`io.CopyN`); anything but exactly size bytes followed by EOF -> "".
2. Every caller passes the lock's program size (`l.Size`, > 0 since #1475's lock check).
3. The Go check of the fetched file in root's work folder compares its size first too.

## Decisions

- No new limit of our own: the lock's size is the bound (signed, > 0).

## Risks

- None for a correct engine: its size is the lock's.

## Tests

- A sparse file of 1 TiB at `current/<name>` with the pin's folder name: rejected in milliseconds (the update run
  finishes and fetches the engine).
- `sumExact` on a reader that yields more than the size (a file that grows after the fstat): rejected; fewer: rejected.
- `run-go.sh -run Engine` in the Linux container with zstd, the full `./...`; typecheck; check:prepush.

## Result

Built as planned. `engineFileSum` takes the pinned size and fstats the open file before reading; `sumExact` hashes at
most size+1 bytes and wants exactly size then EOF; its three callers pass `l.Size`; the Go check of the fetched file in
root's work folder (`bundle.HashFile` before) does the same. Tests: `TestEngineHugeSparseFileIsNotHashed` (a 1 TiB
sparse file at the pin's folder: rejected in milliseconds, the run fetches and installs the engine),
`TestSumExactIsBounded` (an endless reader: at most 7 bytes read for a 6-byte pin). After #1479 merged: its
`claimStaged` call passes `l.Size` too, and `tidyStaged` reads its folder in chunks of 256 names, at most
`engineTidyMax` (4096) per run (`TestTidyStagedIsBounded`).
