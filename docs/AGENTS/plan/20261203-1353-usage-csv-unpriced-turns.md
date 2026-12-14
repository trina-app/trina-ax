# Preserve unpriced turn counts in usage CSV exports

- Version impact: patch. The export gains one trailing numeric column.
- Scope: Admin usage CSV, its unit tests and the browser download tests.

Export each usage row's unpriced turn count alongside the known cost. Use zero
when the API omits a zero count. Check fully priced, partly priced and entirely
unpriced rows, an empty report, and downloads across groupings and locales.

## Result

The CSV appends `unpriced_turns` after `attribution`. Tests cover both zero
and positive costs, omitted or explicit zero counts, and partial pricing.
