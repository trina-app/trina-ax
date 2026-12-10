# A Chrome profile added later turns itself on

- Date: 2026-12-04
- Status: accepted
- Supersedes: parts of [20261201-chrome-standalone-local-mcp](20261201-chrome-standalone-local-mcp.md) (an offer never
  carries "all sites"; only a click turns standalone on) and [20261202-chrome-local-installer](20261202-chrome-local-installer.md)
  (the installer opens each profile; the popup's button downloads from trina.app)
- Branch: feat/chrome-profile-ux (the owner: "개 쉽고 직관적이어야함", walk on dev e23a44c77e)

- **Ask:** adding a Chrome profile must be dead easy for people who are not developers. The walk found: a profile added
  after the installer ran offered the 60 MB installer again and said "restart your AI app"; the AI listed it as
  "not connected"; a missing installer file left the guide "waiting" forever; the desktop app's Connect all skipped
  profiles without the extension and never connected them after it was added; names were the browser's defaults.
- **Rule:**
  - *Standalone turns itself on.* At the worker's start, install, its 1-minute alarm and when the popup opens, a profile
    where standalone was never turned on or off looks quietly whether the program is on this computer (a native connect
    with nothing sent, closed after 1.5 s: Chrome says "not found" at once when it is not). When it is, standalone goes on
    with no click (`auto`). A profile whose person pressed Stop using stays off, and its popup offers one button
    **Turn on in this profile**, never the installer. A profile skipped in "Connect all" stays off: the program keeps the
    skip list in its own folder (`skip.json`, 0600) and says `skipped` in its ready frame, and an `auto` profile goes off
    again. A profile's own first choice (a site answer, Rename, all sites) makes it the person's: a later skip never
    turns it off. Pages any program can open never turn on a profile its person turned off: `pair.html#local` (the
    AI's connect tool, Connect all) only does what the worker's own look does and says "turned off here" otherwise,
    and the guide page starts nothing unless opened by the popup's Download.
  - *The installer opens nothing.* The double-click installer only checks that some profile has the extension; each
    profile turns itself on (the guide's profile at once, the others within a minute or when they open). The setup
    command keeps opening them (developers asked for the checklist).
  - *Restart advice only when it applies.* A running local MCP server looks for new profiles every 5 s, so it joins a
    profile turned on later by itself. The popup says "if your AI app was open, quit it and open it again" only when no
    AI app joined 8 s after the program answered.
  - *Downloads say when they fail.* The guide asks GitHub's API about release `chrome-v<version>` (open to any page, no
    new permission) and downloads the asset from github.com. No release, no file or no internet: at once "could not be
    downloaded" with Download again (and Terminal on Mac and Linux). The store upload job first checks that every
    installer file of LOCAL_SETUP_FILES is on the release (`chrome-extension/setup-files.ts`), and warns when the
    trina.app redirect of the Terminal command does not reach it.
  - *All sites in all profiles.* The popup's **Allow all sites in all my profiles** allows all sites here and tells the
    program, which keeps a hint (`all-profiles`) and passes it to the other profiles. Their first site question then
    offers **Allow all sites in this profile too** in place of Always allow (three plain buttons, focus on Don't
    allow: the hint gives no emphasis, since any program can write it). It is a hint only: no profile allows anything without its
    own person's click, because any program of this OS user can write that hint or talk to the program (the AI app
    included), and the extension is the one gate between the AI and the person's signed-in sites. One click per profile,
    only when that profile is first used.
  - *Names.* A profile shows as its name with its Google account ("Work (ann@acme.com)"; an account alone over a name
    the browser made up) in the popup, the ask window (every kind, this computer's addresses too) and the AI's list. The
    popup's Rename gives it the person's own name; the program uses it and keeps the browser's as `chromeName`, and
    `matchProfile` takes the name, the browser's name or the account, whole or by its words ("업무 프로필" → "업무").
  - *Desktop app.* Settings › AI browser: Connect all includes profiles without the extension (their store page opens,
    one notice says why); the page reads the profiles every 3 s while a store page is open, with no time limit, and
    connects each profile as soon as its extension is in. The button reads "Add to Chrome" (Edge, Brave), and the row
    says why it is not connected.
  - *Second UX walk (same day).* The popup has one site choice: ask for each new site / all sites in this profile /
    all sites in all my profiles (the copy-sites link is gone). The all-sites-too card keeps Always allow as its main
    button and offers "all sites in this profile too" as a link with its reason and the banking exception.
  - *Remove leaves nothing.* The program keeps an installation id (made at install, kept over an update, gone with
    Remove); a profile whose grants were made under another id drops them at its next ready (its name stays), and
    the removing profile starts fresh.
  - *A turned-off profile tells the truth.* Asked for by an AI app (`pair.html#local`), it lets the program know for a
    minute (`local.hello` with `off`); the AI app hears "turned off by the user, ask them to press Turn on in this
    profile" at once, every call there is refused with that text, and the tab says "This profile is turned off" with
    the Turn on button and closes once it is on. The AI's list leaves out a profile still being named.
  - Connect all profiles shows only while a profile of this computer is not connected; its page has Close. Stop is the
    main button of the Stop screen, Remove a red link with what it does.
- **Why:** each extra screen was a place where a person stopped. Auto-on is what Connect all did with a window per
  profile; doing it in the background removes the windows without changing what is allowed (sites still ask).
- **Left out:** turning other profiles' "all sites" on without their click (see above); the trina.app redirect is the
  website's (it answers 404 since the locale redirect; the popup no longer depends on it).
- **Tests:** `tests/unit/chrome-profile-auto-on.test.ts`, `chrome-local-setup.test.ts`, the popup and guide e2e on
  Chrome for Testing, `web/test/unit/chrome-link.test.tsx`.
- **Version impact:** extension patch, 0.12.4 (the owner's release number; new frames are optional both ways and older
  programs ignore them, no new permission), app patch.
