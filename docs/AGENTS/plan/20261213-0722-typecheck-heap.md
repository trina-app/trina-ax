# Root typecheck: room for the compiler's memory

- Date (UTC): 2026-12-13 07:22
- Branch: `fix/typecheck-heap`
- Status: done
- Where: root `package.json` (the `typecheck` script). Why: the one command CI, check:prepush and people run.
- Version impact: none. Build tooling only; nothing in the product changes.

## Goal

The queue's "typecheck, docs, native, relay" job fails on dev's own tree with "JavaScript heap out of memory"
(merge_group runs 49078538755 for #1452 and 49078542039 for #1459, both at the root `tsc -p tsconfig.json`). The root
project needs about 4.18 GB on dev today (`tsc --extendedDiagnostics`: Memory used 4,177,458K), and Node's default old
space on the runner stops near 4.1 GB. Any PR that adds a few types now crosses it.

## Scope

In: `NODE_OPTIONS=--max-old-space-size=8192` on the root `tsc` of `bun run typecheck` (the runners have 16 GB).
Out: splitting the root project or trimming its types (the lasting fix, for the area owners).

## Steps

1. Prefix the root `tsc` in the `typecheck` script.
2. Run `bun run typecheck` and `bun run check:prepush`.

## Decisions

None.

## Risks

None for the product. Machines with less than 8 GB free can still run it (the limit is a ceiling, not a reservation).

## Tests

`bun run typecheck`, `bun run check:prepush`.

## Result

As planned.
