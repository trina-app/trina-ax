# Store screenshots: what to reshoot for 0.10.x

Current files: `screenshots/{en,ko}-{1-hero,2-setup,3-panel,4-profiles,5-proof}.png` (shot against 0.9.x, green
Google-style palette). Reshoot after the `chrome-v0.10.x` release build is in a real Chrome; fictional site names only.

| File | Verdict | Why |
|---|---|---|
| 1-hero | Reshoot, new message | The lead is now "Use it from Claude Code, Codex or Claude. No account needed." Show Claude Code asking for a page and the Chrome window working, not a team chat. |
| 2-setup | Reshoot, now the Claude Code setup (the new screenshot asked for) | Show the popup's "Use with Claude Code or Codex" with the one command and Copy, then Terminal's few lines, then "Claude Code connected". Replaces the old "Connect to your team" setup. |
| 3-panel | Reshoot (must) | The side panel was redesigned in #891: Trina AX tokens (orange, warm neutrals, light and dark), no green, header icons, one composer box with "+" and a labelled "answering AI" menu, plain answers with folded "N steps", starters in the empty state. The old shot shows the old look. |
| 4-profiles | Reshoot, new content | Show "Connect all profiles": the live checklist (connected / install needed / skipped) for work and personal profiles. |
| 5-proof | Keep (30/40) | The benchmark has not changed (our 2026-11-30 run: 30/40, tied with Aside, 42.9 s). Only re-render if the footnote or palette should match the new look; the numbers stay. |

Optional sixth image: "Team mode" (popup Connect + team chat), now second in the order.

Rules: 1280x800 (or 640x400), 24-bit PNG without alpha, English and Korean sets, no real customer names or addresses,
no personal paths in Terminal (use a throwaway user). The promo tile `promo-small-440x280.png` also carries the old
line; refresh it with image 1's message.

Order in the console: 1-hero, 2-setup, 4-profiles, 3-panel, 5-proof.

## 0.12.5 (2026-12-04)

`screenshots/{en,ko}-2-installer.png` (Download the installer, the guide page, connected) and
`{en,ko}-3-profiles-connected.png` (Connect all profiles with the account emails) are the console's slots 2 and 3 for
0.12.5. They are the extension's real popup and pages (built from `chrome-extension/dist`, loaded in Chrome for Testing
with throwaway data, helper answers mocked), laid out in the house style, 1280x800.
