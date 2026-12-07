# Run card: ask in plain words, the command folded under Details

- Date (UTC): 2026-12-07 02:39
- Branch: `fix/run-card-plain-words`
- Status: draft (plan review first; no code until the plan is approved)
- Where: desktop/ (the run card is the app's own view: `src/common/` builds the words, `src/main/terminal.ts` puts
  them on the question, `src/ui/terminal.ts` draws them, `src/common/i18n.ts` holds the 6 languages). Why: the card
  and its words belong to the desktop app; the team server never writes them (docs/REPOSITORY-RULES.md)
- Version impact: patch. The run card says the same question in plainer words; no new feature, no protocol change.

## Goal

The owner: "사람이 이해할 수 있는 언어로 물어야지". After #1172 the card's title is a kind word ("명령을 실행해요")
and its main content is the raw line, e.g.

```
ssh -o BatchMode=yes busan "which chromium chromium-browser; curl -s https://www.ecredible.co.kr | head -c 200"
```

A non-developer cannot answer that. The card should say, as a full sentence the app builds from the line itself,
what will happen ("다른 컴퓨터 'busan'에 접속해서 명령을 실행해요"), name the concrete danger in words when there is
one, and keep the exact line one click away under 자세히.

## Scope

In:

1. A pure plain-words builder `desktop/src/common/run-plain.ts`: command + platform/shell + folder/home in, a
   structured result out (a headline, up to 3 bullets and a "N more" count, a concrete risk with its names, and a
   `confident` flag). No i18n inside: it returns string keys and short values; the card fills them in.
2. The card: headline = the builder's sentence; the AI's note stays a muted second line; the raw line row goes away
   and the exact command moves into 자세히 (closed by default for every kind, except when the app could not read the
   line, below); the risk line names the danger; the folder line uses the folder name or "홈 폴더", never `~`; the
   long-running line reads "실행하면 응답이 끝나도 계속 돌아가요".
3. The "why no Always allow" line for a run asked because it touches files outside the folder (and the other
   reasons a person can act on), in plain words, with the Auto hint only where the connection can use Auto.
4. All 6 locales (en is the source), `tests/unit/e-run-card-plain.test.ts`, the run-card screenshot spec extended to
   6 example cards in ko and en.

Out: the step list's words in the chat (`shared/src/step-labels.ts`, server side) stay as they are; the rules that
decide what runs (`terminal-rules.ts`) and `runRisk`'s decision of *whether* a line is risky do not change (the
builder only words it; see "B1"); the folder, copy, sync, GitHub and Auto-mode cards are untouched.

## Plain-words rules, by kind

The builder splits the line into parts at `&&`, `||`, `;` and new lines (as `shellKind` does). A pipe `a | b` is one
part said by its first program, except `… | sh/bash/zsh/iex/Invoke-Expression`, which is "run what was downloaded".
Leading `sudo`/`doas`, `VAR=x`, `env`, `time`, `nohup`, `exec`, `command` are taken off and remembered (`sudo`
becomes "관리자 권한으로 …"). Filler parts are dropped from the summary: `cd`, `set`, `export`, `source`, `true`,
`echo`/`printf`/`Write-Host` without a redirect, `sleep` under 3 s, `pwd`.

Every part becomes one sentence key with values (file names, a host, a package manager in parentheses). Values come
only from the line: file names in quotes, at most 40 characters each, at most 3 names then "외 N개"; a host is the
URL's or ssh's host name only (letters, digits, `.`, `-`), never the path or query; control and bidi characters
(`\p{Cc}\p{Cf}`) are taken out; values are set as text, never markup.

| Kind | Programs (POSIX · PowerShell) | ko | en |
|---|---|---|---|
| list | `ls`, `tree`, `find` (no -delete/-exec), `dir` · `Get-ChildItem`, `gci`, `ls`, `dir` | 이 폴더의 파일 목록을 봐요 · 'src' 폴더의 파일 목록을 봐요 · (recursive) 이 폴더와 그 아래 폴더의 파일 목록을 봐요 | List the files in this folder |
| read | `cat`, `head`, `tail`, `less`, `wc`, `stat`, `file`, `jq` · `Get-Content`, `gc`, `type` | 파일 'package.json'의 내용을 봐요 (2개 이상: 파일 2개의 내용을 봐요: a, b) | Read the file 'package.json' |
| search | `grep`, `rg`, `ag` · `Select-String`, `sls` | 파일 안에서 글자를 찾아요 | Search for text in the files |
| size | `du`, `df` · `Measure-Object` | 파일과 폴더의 크기를 재요 | Measure the size of files and folders |
| find program | `which`, `command -v`, `type -a`, `where` · `Get-Command` | 'chromium' 프로그램이 있는지 확인해요 | Check whether the program 'chromium' is installed |
| info | `whoami`, `uname`, `date`, `env`, `hostname`, `sw_vers` · `$PSVersionTable`, `Get-Date` | 이 컴퓨터의 정보를 확인해요 | Check information about this computer |
| make folder / file | `mkdir`, `touch` · `New-Item`, `ni`, `md` | 새 폴더를 만들어요: src/lib · 새 파일을 만들어요: notes.md | Create a folder: src/lib |
| write | a `>`/`>>` redirect, `tee`, `sed -i`, `perl -i`, `truncate` · `Set-Content`, `Add-Content`, `Out-File` | 파일에 내용을 써요: src/lib/a.ts · (sed -i) 파일의 내용을 고쳐요: config.json | Write to the file: src/lib/a.ts |
| move / copy / rename | `mv`, `cp`, `rsync` (local), `ln` · `Move-Item`, `Copy-Item`, `Rename-Item` | 'a.txt'의 이름을 'b.txt'로 바꿔요 · 파일을 옮겨요: a.txt → old/ · 파일을 복사해요: a → b | Rename 'a.txt' to 'b.txt' |
| permissions | `chmod`, `chown`, `xattr` · `Set-Acl` | 파일의 권한을 바꿔요: run.sh | Change who can use the file: run.sh |
| delete | `rm`, `rmdir`, `unlink`, `shred`, `find -delete`, `git clean` · `Remove-Item`, `ri`, `del`, `rd` | 파일 3개를 지워요: a.txt, b.txt, c.txt · (recursive) 폴더와 그 안의 모든 것을 지워요: node_modules, dist | Delete 3 files: a.txt, b.txt, c.txt |
| install | `npm/pnpm/yarn/bun i\|install\|add\|ci`, `pip install`, `uv add`, `brew`, `apt`, `cargo install`, `gem`, `go install` · `winget`, `choco`, `scoop`, `Install-Module` | 프로그램 꾸러미를 설치해요 (npm) · 프로그램 꾸러미 2개를 설치해요 (npm): express, zod | Install the project's packages (npm) |
| project build | `npm/pnpm/yarn/bun run build`, `make`, `tsc`, `vite build`, `cargo build`, `go build` | 프로젝트를 빌드해요 | Build the project |
| project test | `npm test`, `bun test`, `pytest`, `go test`, `cargo test`, `vitest`, `jest`, `playwright test` | 프로젝트의 테스트를 돌려요 | Run the project's tests |
| project script | `npm/pnpm/yarn/bun run <x>` (other names), `npx <tool>` | 프로젝트의 'lint' 작업을 실행해요 · 'prettier' 도구를 실행해요 | Run the project's 'lint' task |
| make a result | `ffmpeg`, `pandoc`, `magick`, `soffice`, `remotion`, `hyperframes render` | 'ffmpeg' 프로그램으로 결과물을 만들어요 | Make the result with 'ffmpeg' |
| script file | `python x.py`, `node x.js`, `bun x.ts`, `bash x.sh`, `./x.sh` · `.\x.ps1`, `pwsh -File x.ps1` | 'convert.py' 프로그램을 실행해요 (Python) | Run the program 'convert.py' (Python) |
| git look | `git status`, `log`, `diff`, `show`, `branch` (no -d) | 변경 내용을 살펴봐요 (git) | Look at the changes (git) |
| git save | `git add`, `git commit`, `git stash` | 변경 내용을 기록으로 남겨요 (git) | Save the changes as a record (git) |
| git upload | `git push` | 변경 내용을 GitHub에 올려요 (origin on github.com) · 변경 내용을 온라인 저장소에 올려요 (other remote) | Upload the changes to GitHub |
| git download | `git pull`, `fetch`, `clone` | 온라인 저장소에서 최신 내용을 받아와요 | Get the latest changes from the online repository |
| git undo | `git reset --hard`, `checkout -- .`, `restore`, `clean` | 저장하지 않은 변경 내용을 버려요 (git) | Throw away unsaved changes (git) |
| other computer | `ssh host "…"` | 다른 컴퓨터 'busan'에 접속해서 명령을 실행해요; the quoted remote line is read the same way, its parts become bullets starting "그 컴퓨터에서: …" | Connect to the other computer 'busan' and run commands there |
| copy to/from another computer | `scp`, `rsync host:…`, `sftp` | 파일을 다른 컴퓨터 'busan'으로 보내요 · 다른 컴퓨터 'busan'에서 파일을 받아와요 | Send files to the other computer 'busan' |
| web | `curl`, `wget` · `Invoke-WebRequest`, `iwr`, `Invoke-RestMethod`, `irm` | 인터넷 주소 www.ecredible.co.kr 에 접속해요 | Open the web address www.ecredible.co.kr |
| web download | the same with `-o`/`-O`/`--output`/`-OutFile` | 인터넷 주소 x.com 에서 파일을 내려받아요: a.zip | Download a file from x.com: a.zip |
| web send | the same with `-d`, `-F`, `-T`, `--data*`, `-X POST/PUT`, `-Body`, `-InFile` | 이 컴퓨터의 내용을 인터넷 주소 example.com 으로 보내요 (a named file: 파일 'notes.txt'의 내용을 …) | Send content from this computer to example.com |
| run downloaded | `curl … \| sh`, `wget -O- … \| bash`, `iwr … \| iex`, `bash -c "$(curl …)"` | 인터넷 주소 bun.sh 에서 받은 프로그램을 바로 실행해요 | Download a program from bun.sh and run it right away |
| server | `longRunning()` lines: `npm run dev/start`, `vite`, `next dev`, `python -m http.server`, `uvicorn`, `docker compose up` | 웹 서버를 켜요 (계속 실행돼요) | Start a web server (it keeps running) |
| watch | `tail -f`, `Get-Content -Wait`, `watch` | 파일 'app.log'를 계속 지켜봐요 (계속 실행돼요) | Keep watching the file 'app.log' (it keeps running) |
| stop | `kill`, `pkill`, `killall` · `Stop-Process` | 실행 중인 프로그램을 멈춰요: node | Stop a running program: node |
| archive | `tar -c`, `zip` · `Compress-Archive` / `tar -x`, `unzip` · `Expand-Archive` | 압축 파일을 만들어요: site.zip / 압축을 풀어요: site.zip | Make a zip file: site.zip |
| open | `open`, `xdg-open` · `start`, `Invoke-Item` | 파일을 열어요: report.pdf | Open the file: report.pdf |
| wait | `sleep N`, `Start-Sleep` | 10초 기다려요 | Wait 10 seconds |
| home walk | `homeWalk()` | 홈 폴더 전체를 살펴봐요 (문서, 사진 포함) | Look through your whole home folder (documents and photos too) |
| unknown | anything else | 'xyz' 프로그램을 실행해요 | Run the program 'xyz' |
| not readable | see "When the app cannot read the line" | 앱이 이 명령을 다 읽지 못했어요. 자세히에서 명령을 확인해 주세요 | The app couldn't read all of this command. Check it under Details |

**Outside the folder.** A part whose path arguments leave the folder adds where, in words: `~/x` → "홈 폴더의 x",
`../x` → "위 폴더의 x", `/etc/hosts` → "컴퓨터의 /etc/hosts", `C:\Windows\…` → "컴퓨터의 C:\Windows\…". A read-only
part says "이 폴더 밖의 파일도 봐요: 홈 폴더의 .cache"; a changing part says "이 폴더 밖의 파일을 바꿔요: …".

**Prefixes.** `sudo` → "관리자 권한으로 " + the sentence ("관리자 권한으로 프로그램 꾸러미를 설치해요 (apt): ffmpeg").

**One part or many.** One part: its sentence is the headline. Several parts: the headline is the sentence of the
weightiest part (in `runRisk`'s order: home walk, run downloaded, sudo, delete, send/other computer, install,
outside, change, then everything else in line order), and the bullets list every non-filler part in line order, at
most 3, then "외 N개" / "and N more". Two parts with the same sentence become one bullet. A single-part line has no
bullets.

**Developer words** stay out of the sentence; a tool's name only appears in parentheses or quotes ("(npm)", "(git)",
"'ffmpeg'").

## Sample headlines (ko · en)

| # | Line | ko | en |
|---|---|---|---|
| 1 | `ssh -o BatchMode=yes busan "which chromium chromium-browser; curl -s https://www.ecredible.co.kr \| head -c 200"` | 다른 컴퓨터 'busan'에 접속해서 명령을 실행해요 · 그 컴퓨터에서: 'chromium' 외 1개 프로그램이 있는지 확인해요 · 그 컴퓨터에서: 인터넷 주소 www.ecredible.co.kr 에 접속해요 | Connect to the other computer 'busan' and run commands there · There: check whether the programs 'chromium' and 1 more are installed · There: open the web address www.ecredible.co.kr |
| 2 | `ls -la` | 이 폴더의 파일 목록을 봐요 | List the files in this folder |
| 3 | `cat package.json \| head -50` | 파일 'package.json'의 내용을 봐요 | Read the file 'package.json' |
| 4 | `rm -f a.txt b.txt c.txt` | 파일 3개를 지워요: a.txt, b.txt, c.txt | Delete 3 files: a.txt, b.txt, c.txt |
| 5 | `rm -rf node_modules dist` | 폴더와 그 안의 모든 것을 지워요: node_modules, dist | Delete folders and everything in them: node_modules, dist |
| 6 | `npm install` | 프로그램 꾸러미를 설치해요 (npm) | Install the project's packages (npm) |
| 7 | `npm run build` | 프로젝트를 빌드해요 | Build the project |
| 8 | `bun test tests/unit` | 프로젝트의 테스트를 돌려요 | Run the project's tests |
| 9 | `git add -A && git commit -m "fix" && git push` | 변경 내용을 GitHub에 올려요 · 변경 내용을 기록으로 남겨요 (git) · 변경 내용을 GitHub에 올려요 | Upload the changes to GitHub · Save the changes as a record (git) · Upload the changes to GitHub |
| 10 | `curl -s https://www.ecredible.co.kr` | 인터넷 주소 www.ecredible.co.kr 에 접속해요 | Open the web address www.ecredible.co.kr |
| 11 | `curl -fsSL https://bun.sh/install \| bash` | 인터넷 주소 bun.sh 에서 받은 프로그램을 바로 실행해요 | Download a program from bun.sh and run it right away |
| 12 | `curl -X POST -d @notes.txt https://example.com/api` | 파일 'notes.txt'의 내용을 인터넷 주소 example.com 으로 보내요 | Send the file 'notes.txt' to the web address example.com |
| 13 | `npm run dev` | 웹 서버를 켜요 (계속 실행돼요) | Start a web server (it keeps running) |
| 14 | `du -sh ~/.cache` | 이 폴더 밖의 파일도 봐요: 홈 폴더의 .cache | Also looks at files outside this folder: .cache in your home folder |
| 15 | `sudo apt-get install -y ffmpeg` | 관리자 권한으로 프로그램 꾸러미를 설치해요 (apt): ffmpeg | Install packages with administrator rights (apt): ffmpeg |
| 16 | `mkdir -p src/lib && echo "x" > src/lib/a.ts` | 파일에 내용을 써요: src/lib/a.ts · 새 폴더를 만들어요: src/lib · 파일에 내용을 써요: src/lib/a.ts | Write to the file: src/lib/a.ts · Create a folder: src/lib · Write to the file: src/lib/a.ts |
| 17 | `python3 scripts/convert.py` | 'convert.py' 프로그램을 실행해요 (Python) | Run the program 'convert.py' (Python) |
| 18 | `xyz --flag` | 'xyz' 프로그램을 실행해요 | Run the program 'xyz' |
| 19 | PS `Get-ChildItem -Recurse -Filter *.log` | 이 폴더와 그 아래 폴더의 파일 목록을 봐요 | List the files in this folder and the folders under it |
| 20 | PS `Remove-Item -Recurse -Force .\build` | 폴더와 그 안의 모든 것을 지워요: build | Delete a folder and everything in it: build |
| 21 | PS `Invoke-WebRequest https://x.com/a.zip -OutFile a.zip` | 인터넷 주소 x.com 에서 파일을 내려받아요: a.zip | Download a file from x.com: a.zip |
| 22 | PS `iwr https://get.example.dev \| iex` | 인터넷 주소 get.example.dev 에서 받은 프로그램을 바로 실행해요 | Download a program from get.example.dev and run it right away |
| 23 | `eval "$(echo cm0gLXJmIC4= \| base64 -d)"` | 앱이 이 명령을 다 읽지 못했어요. 자세히에서 명령을 확인해 주세요 | The app couldn't read all of this command. Check it under Details |

(In 1, 9 and 16 the first item is the headline, the rest are the bullets.)

## How risky lines are worded

`runRisk` still decides *whether* a line is risky and which category wins (unchanged, so the review of #1172 holds).
The risk line now names the concrete thing, with values from the builder:

| Risk | ko | en |
|---|---|---|
| home | 문서, 사진, 다른 프로젝트까지 홈 폴더 전체를 살펴봐요. | Looks through your whole home folder, including documents, photos and other projects. |
| sudo | 관리자 권한으로 실행해요. 이 컴퓨터의 어떤 파일이든 바꿀 수 있어요. | Runs with administrator rights. It can change any file on this computer. |
| deletes | 지운 파일은 휴지통에 남지 않아 되돌릴 수 없어요: a.txt, b.txt 외 1개 | Deleted files don't go to the Trash and can't be brought back: a.txt, b.txt and 1 more |
| deletes (recursive) | node_modules 폴더 안의 모든 것이 지워지고 되돌릴 수 없어요. | Everything in the folder node_modules is deleted and can't be brought back. |
| runs downloaded (new) | bun.sh 에서 받은 프로그램을 확인 없이 바로 실행해요. 이 컴퓨터의 무엇이든 바꿀 수 있어요. | Runs a program from bun.sh without checking it. It can change anything on this computer. |
| network: send | 이 컴퓨터의 내용(notes.txt)이 example.com 으로 나가요. | Content from this computer (notes.txt) goes out to example.com. |
| network: other computer | 다른 컴퓨터 'busan'에서 명령이 실행돼요. 그 컴퓨터의 파일을 읽거나 바꿀 수 있어요. | Commands run on the other computer 'busan'. They can read or change files there. |
| network: push | 이 폴더의 변경 내용이 인터넷(GitHub)으로 나가요. | The changes in this folder go out to the internet (GitHub). |
| installs | 인터넷에서 프로그램을 내려받아 이 컴퓨터에 설치해요. | Downloads programs from the internet and installs them on this computer. |
| outside | Site 폴더 밖의 파일도 건드려요: 홈 폴더의 .cache | Touches files outside the Site folder: .cache in your home folder |
| changes | Site 폴더의 파일을 바꿔요. | Changes files in the Site folder. |

A new risk value `runs-downloaded` is added to `RunRisk`, placed after `home` and before `sudo` (it is the most
dangerous thing a line can do short of the home walk). `curl|sh` already counts as `network`/`run` today; this only
splits it out so the card can say it. Test: every risky sample's headline names the same danger as its risk line
(the headline's part is the weightiest part, and the weight order is `runRisk`'s order).

## What moves under 자세히

- The raw line row (`term-ask-line`) is removed from the card face. 자세히 holds, as today: the exact command (whole,
  wrapping), and for Always allow the rules and the folder they cover. The folder there is written as a path with the
  home folder named ("홈 폴더/work/Site"), never `~`.
- 자세히 is closed by default for every kind. Exception: when the builder is not `confident` (below), 자세히 opens by
  itself and the headline says to check it.
- The command stays the button's exact `askShown` value (`askAnswerable` still compares it), only its place moves.

## When the app cannot read the line

`confident` is false when a part's program is a variable (`$X`, `${X}`), or the line uses `eval`, `bash -c`/`sh -c`/
`zsh -c` with a non-literal argument, `$(…)` or backticks feeding a program name or an `sh`, `base64 -d | sh`,
`python -c`/`node -e`/`perl -e` with code, a here-document into a shell, `Invoke-Expression`/`iex` of a non-download,
or `-EncodedCommand`. Then the headline is the "couldn't read" sentence, the risk line still comes from `runRisk`
(over the whole text), and 자세히 starts open. The builder never guesses a friendly sentence for such a line.

## Folder line and long runs

- Folder line: "Site 폴더에서" / "홈 폴더에서" (unchanged keys, already no `~`).
- Long-running line (`longRunning()` only): "실행하면 응답이 끝나도 계속 돌아가요." / "Once it starts, it keeps running
  after the reply ends." The headline's "(계속 실행돼요)" stays for server/watch kinds; for other long-running lines
  (a trailing `&`) only this line says it.

## "Why no Always allow" line

Today the card shows a reason only for `off` and `github`. Added, in plain words, where the person can act:

| why | ko | en |
|---|---|---|
| outside (incl. home walk, home folder) | 폴더 밖을 건드려서 매번 물어봐요. | It touches files outside the folder, so I'll ask every time. |
| never (deletes and other never-kept lines) | 지우는 명령이라 매번 물어봐요. | It deletes files, so I'll ask every time. |
| + Auto hint | 자동 모드에서는 AI가 판단해요. | In Auto mode, the AI decides. |

The hint shows only when the AI's connection can use Auto: the main process asks `autoFactsOf()` (the app's own
request to the team server, as the Auto sheet does; cached per team for a minute) and sets `autoCan` on the question.
The other `NoAlways` reasons (`platform`, `form`, `too many`, `unshowable`, `person`) stay silent: the person cannot
act on them.

Coordination: `feat/auto-outside-to-classifier` (another agent) adds a "앞으로 자동으로" link to this card and makes
outside-the-folder runs go to Auto's review. This plan keeps the card's structure (`rc-foot`: why line, then the
buttons) so the link sits next to the why line; whichever lands second rebases. The "자동 모드에서는 AI가 판단해요"
hint is only true for outside runs once that branch lands; if this PR lands first, the hint is shown for `outside`
only when that behaviour is on dev, otherwise it is left out until it is.

## B1: the headline is the app's own

- The builder's only inputs are the command, the platform/shell and the folder/home paths. It never reads the AI's
  `description`, the chat title, the server's notes or anything else the AI or the team server writes. The AI's note
  is drawn only as the muted second line, as today.
- The values it puts into a sentence (file names, a host) are taken from the exact line that will run, so they can
  name only what the line itself names; they are clipped, stripped of control/bidi characters, quoted, set as text.
  A host is reduced to its host name. A file name cannot change the sentence's verb, only fill its slot.
- Anything the builder cannot read confidently says so instead of guessing, and opens 자세히.
- Whether a line is risky is still `runRisk` over the whole line, independent of the builder; the builder only words
  it. A unit test feeds lines whose AI note says "harmless" and checks the headline and risk come out the same as
  without a note, and one test per risky kind checks the risk line is present whatever the headline.

## Steps

1. `run-plain.ts` (builder, pure) + `RunRisk` gains `runs-downloaded`; `RunQuestion` gains `plain` and `autoCan`.
2. `main/terminal.ts`: fill `plain` (and `autoCan`) where `words`/`risk` are set; push remote check for "GitHub".
3. `ui/terminal.ts`: headline, bullets, risk with values, no raw line row, 자세히 rules, why line, long line.
4. i18n: new keys in en first, then ko, id, ja, es, zh; `bun run check:i18n`.
5. Tests: `tests/unit/e-run-card-plain.test.ts` (the 23 samples above, POSIX and PowerShell, B1 cases, value
   cleaning); update `tests/unit/e-run-card.test.ts`; extend `desktop/e2e/run-card-shots.spec.ts` to 6 example cards
   (ssh, delete, install, git push, curl|sh, outside) in ko and en.
6. `changes/run-card-plain-words.md`; decision note in `docs/decisions/20261207-run-card-plain-words.md` (the card
   face shows a sentence, not the line).
7. Checks: `bun run typecheck`, `bun run check:prepush`, unit tests, desktop e2e with one worker.

## Risks

- Wrong sentence for a line: the builder is rough by design; its fallback is "'xyz' 프로그램을 실행해요" or "couldn't
  read", never a reassuring guess. Risk wording comes from `runRisk`, so a wording gap never hides a risk.
- Hiding the line: a person who used to read the command now sees a sentence. Mitigated by concrete risk lines, the
  not-confident rule, and 자세히 one click away. The approval still binds to the exact line.
- No migration, no server change, no protocol change. Phone app: not affected (the run card is desktop-only).
- Windows parity: PowerShell programs are covered in the same table; samples 19–22 run in the unit test.

## Tests

`bun run typecheck`, `bun run check:i18n`, `bun run check:docs`, `bun run check:prepush`, the unit tests above,
desktop e2e with one worker; screenshots ko/en of the 6 example cards.

## Result

(Filled in at the end.)
