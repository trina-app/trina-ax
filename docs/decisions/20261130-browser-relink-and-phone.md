# One browser profile keeps one link however it is linked again; an unreachable one says so; a phone says it is the phone

- Date: 2026-11-30
- Status: accepted
- Supersedes: none (changes: how a link is renewed and named ([20261130-browser-qa-run2](20261130-browser-qa-run2.md)
  "a link knows its profile"); what a phone turn tells the AI (the same file, "phones"); which browser site cards are
  the same card after a press ([20261122-late-card-answer-resumes](20261122-late-card-answer-resumes.md)))
- Branch: fix/chrome-qa-run3 (QA run 3, 11-30: A-75 Fail, A-76, F1, A-07, A-04, B-04, B-13)

- **Ask:** a profile linked through the desktop app whose extension was removed showed "Last used 2 minutes ago", the
  app offered no Connect for it, and adding the extension again and connecting from its icon made a second row (the old
  one a ghost). A chat from a phone said Chrome "isn't connected yet … connect it in Settings". Always on a site card
  after a language change was recorded as chosen but not kept, and a second card asked again. An Edge profile linked
  by the app was named and listed as "Chrome on Mac".
- **Rule, one link per profile:** a redeemed code renews, in this order, the link whose token the install still holds
  (`previous`); the link of the same profile of the same computer (the code's app profile, or the profile the person's
  open desktop app finds holding the extension's one-time mark); the link with the same profile tag. Else it is one
  more profile. The renewed link keeps its sites and settings; a key or tag another of the person's links claimed moves
  to it. A link renewed for its profile (the extension came back without its token) keeps a name the person gave
  it; only an automatic name ("Chrome on Mac") gives way to the profile's own. An install that still holds its token
  takes the name chosen on Connect, as before.
- **How the extension's own Connect knows its profile:** the extension cannot learn its profile folder, and its storage
  goes with it when it is removed. Two things outlive it and are the profile's alone: (1) the team's Connect page
  (`/connect-chrome`, opened in that profile) keeps a random tag in that profile's storage for the team's address
  (`mycel.chromeProfileTag`, not cleared at sign-out: it names the browser profile, not a person) and asks for the code
  with it; (2) just before it spends a code, the extension writes a random mark into its own storage
  (`chrome.storage.local`, which the browser keeps as a LevelDB log in `<profile>/Local Extension Settings/<our id>/`)
  and sends it; the server asks the person's open desktop windows (`chrome.computer` `find`, 2.5 s) which profile
  holds it, and the app reads only our extension ids' storage folder of each profile (not waiting for Preferences to list
  the extension: the browser writes those seconds late), for those bytes, its logs and two newest tables, without
  blocking the app. A
  random mark found there is that profile. The tag covers a relink from the icon after an icon link; the mark covers
  one after an app link (A-75). Not chosen: the Google account (two computers share it), "the one offline link" (a
  closed profile is offline too), the cookie session (an app link's code comes from the desktop app's session).
- **Limits:** only for a live code of an active member, after its verifier was checked (a code alone never makes the
  person's app look); counted like a list (30 a minute); an older team refuses the field and the extension sends the
  code again without it; an older app or a computer without the app finds nothing (one more link, as before). A link
  made from the icon on a computer without the app, whose extension is then removed and the profile linked through the
  app, still leaves the old row: it reads "Not reachable" and is disconnected by hand.
- **Rule, the browser of an app link:** the app's key names the browser (`chrome`, `edge`, `brave`): the link's browser is
  that ("Edge on Mac", the system from the extension), and a name another of the person's links has gets the browser
  first ("Your Chrome (Edge)") before a number. The MCP list keeps a profile's folder ("Your Chrome (Default)") while any
  row, linked or not, has its name. The Connected notice names the browser unless the name already is it.
- **Rule, an unreachable profile:** a linked profile that is not online reads "Not reachable · last used …" with one line
  of what to do: open the profile, or add the extension again and connect. In the desktop app, for a link the app made
  (its profile key is one of this computer's): the extension gone says so with **Add again**; else that the profile is
  not answering, with **Open**; either runs the app's Connect for that profile, which renews the same link. A link
  matched only by name or account (maybe another computer's) gets the general line and no button.
- **Rule, a phone:** a turn from a phone or tablet (the phone app, or a web window whose device is one) of a person with
  linked profiles tells the AI the profiles are connected on their computer and used from a message sent there; it must
  not say they are not connected or send the person to Settings. `connect_browser_profile` is not offered there.
- **Rule, the same card after a press:** a browser site card's reason is its address, site and profile in words, in the
  language of the moment; comparing the card answered with the card the call raises again leaves it out. An Always
  pressed on a card made in English and replayed after the app switched to Korean is kept (F1: the reason differed, the
  replay saw "something changed", raised a second card silently and dropped the Always).
- **Also:** Cancel on the team's Connect page or in the popup leaves one line in the popup that nothing was connected
  (6 languages). The MCP approval page after a decision shows a heading and one line like its question; after
  "Don't allow" it says the site was not opened. Turning history search on in Settings forgets an MCP app's earlier no
  or unanswered window for that profile. A history search with no profile named searches the open profiles that already
  allow it, quietly, and opens the browser's window only when none does.
- **Security:** the tag and the mark only choose which of the person's own links a code renews; anyone holding a code and
  its verifier could link a browser anyway. The desktop app reads only our extension's storage files (logs and two newest
  tables per profile, 2 MB each) and sends back only the profile's key. The mark is removed from the extension's storage after the
  redeem.
- **Version impact:** patch (fixes of shipped behaviour; migration 470 adds a column to two tables; extension 0.8.2).
