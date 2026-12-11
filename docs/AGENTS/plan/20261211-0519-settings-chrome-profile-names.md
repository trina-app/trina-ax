# Settings › AI browser: each row shows the Chrome profile's own name

- Date (UTC): 2026-12-11 05:19
- Branch: `feat/settings-chrome-profile-names`
- Status: done
- Where: desktop/src/common/chrome-profiles.ts (the one Local State reader), web/src/components/settings/ChromeLink.tsx.
  Why: since extension 0.16.10 the tab mark is plain "[Trina]" (docs/decisions/20261210-chrome-title-mark-plain.md),
  so Settings is where people tell their profiles apart.
- Version impact: patch (a profile is named as Chrome names it; no new setting, no API change)

## Goal

A signed-in Chrome profile that kept Chrome's default name shows in Chrome as the person's Google name ("dion"), but
the desktop app read only Local State `name` and, for such a profile, named the link after its account
("dion@x.com"); a profile with no name at all became its folder ("Profile 8"). With about ten profiles the rows read
as a list of emails. Rows should show the name Chrome shows.

## Scope

In: the desktop app picks the name the way Chrome's profile menu does (a name the person gave; else the Google given
name, else the Google full name; a managed profile Chrome named after its account's domain also gives way to the Google
name); the folder only when nothing else is known. Rows of profiles linked earlier from this computer that are named
after their account or a made-up name show this computer's current name for the profile (a name the person gave with
Rename stays). Mac, Windows and Linux read the same file, so all three change together.
Out: renaming links stored on the server (they take the new name on the next Connect); the extension's own profile
reader (it has none: the name comes from the desktop app).

## Steps

1. `parseLocalState`: Chrome's displayed name (`gaia_given_name`, `gaia_name`) for a default-named or domain-named
   profile; unit tests.
2. `useLinkFacts`: the current name of this computer's profile for a row named after its account, a made-up name or a
   folder; unit test.
3. changes/ note.

## Decisions

None new. Closes the "Left out" item of [20261209-browsers-list-rows](../../decisions/20261209-browsers-list-rows.md)
without the desktop/server/extension work it expected: the name is the same label, picked better at its source.

## Risks

None for data: no migration, no API field, no new words (no i18n). A person's own Rename is never replaced.

## Tests

`bun run typecheck`, `tests/unit/e-desktop-chrome-profiles.test.ts`, `web/test/unit/chrome-link.test.tsx`,
`bun run check:prepush`.

## Result

As planned. `profileName` in desktop/src/common/chrome-profiles.ts picks the name Chrome shows; `shownName` in
ChromeLink.tsx shows this computer's current name for a row linked earlier under its account, a made-up name or a
folder. No new words, so no i18n change. After review: two profiles with one Google name keep their accounts (neither
takes the name, so connect_browser_profile by name stays unambiguous); Rename then Enter with nothing changed saves
nothing; docs/CONNECTIONS.md (the naming rule of the team connection row) updated. A link on the server keeps its old
label until it is linked again from that profile; only Settings shows the new name at once.
