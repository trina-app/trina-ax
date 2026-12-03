package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
	"mycel/native/internal/bootflags"
	"mycel/native/internal/bundle"
	"mycel/native/internal/version"
)

// UpdateResult is `mycel-ctl update --json` (spec 3.6.5 step 6). Exit codes: ok 0, rolled_back 10, verify_failed 20,
// busy 30 (another update holds the lock), error 1.
type UpdateResult struct {
	From        string   `json:"from"`
	To          string   `json:"to"`
	Result      string   `json:"result"`
	RootUpdated bool     `json:"rootUpdated"`
	AppUpdated  bool     `json:"appUpdated"`
	Skipped     bool     `json:"skipped,omitempty"`
	Detail      string   `json:"detail,omitempty"`
	Notes       []string `json:"notes,omitempty"`
	DurationMs  int64    `json:"durationMs"`
	// Engines: what each AI engine's step did (engines.go); absent when the run did not look at them
	Engines []EngineStep `json:"engines,omitempty"`
}

var resultCodes = map[string]int{"ok": 0, "rolled_back": 10, "verify_failed": 20, "busy": 30, "error": 1}

// ReleaseFeed is server/src/system/update.ts ReleaseFeed (the signed channel manifest <feed>/server/<channel>.json).
// A Linux bundle is the entry with os "linux" and the machine's arch. rootSince (feeds from 0.2.19 on): the oldest
// release with the same root files as this one (rootNeeded). needsRoot: in a feed without rootSince, the release's
// root files differ from those of the channel heads it was published over; in one with rootSince, it is kept for the
// updaters of 0.2.18 and older, which read only needsRoot (publish-server.ts: true while rootSince is newer than
// 0.2.18, so such a server never takes a release without the root files it needs).
// urgent and rollout: the staged roll-out the update timer keeps (rollout.go; rollout is read leniently, never a reason to refuse the feed).
type ReleaseFeed struct {
	Version     string       `json:"version"`
	MinFrom     string       `json:"minFrom"`
	Urgent      bool         `json:"urgent"`
	NeedsRoot   bool         `json:"needsRoot"`
	RootSince   string       `json:"rootSince"`
	Notes       string       `json:"notes"`
	PublishedAt string       `json:"publishedAt"`
	Rollout     *rolloutSpec `json:"-"` // read leniently from "rollout" (rollout.go UnmarshalJSON, readRollout)
	// MinReaderRequired: the reader level of the release's build (publish-server.ts; readerlevel.go), 0 = unknown;
	// read leniently from "minReaderRequired" (readMinReader)
	MinReaderRequired int `json:"-"`
	Bundles           []struct {
		OS     string `json:"os"`
		Arch   string `json:"arch"`
		URL    string `json:"url"`
		Sha256 string `json:"sha256"`
		Size   int64  `json:"size"`
	} `json:"bundles"`
}

type updater struct {
	e             *env
	in            *Install
	keys          []string
	maxWait       time.Duration
	healthTimeout time.Duration
	work          string
	arch          string
	res           *UpdateResult
	// scheduled: the update timer's run (--scheduled, schedule.go): wait for a quiet moment until quietBy, and leave
	// the update for later rather than cut answers off, unless force (the last resort)
	scheduled bool
	quietBy   time.Time
	force     bool
	busy      int
	busyWith  string
	// say: an administrator's wait, which tells on stderr how many answers it waits for
	say bool
	// adminUntil: the end of an unscheduled run's wait (an administrator's `mycel-ctl update`, the dev server's timer):
	// one deadline for the root files and the app together, so the two waits are never maxWait each
	adminUntil time.Time
	// marked: root/update-waiting.json was written by this run (removed when the run ends)
	marked    bool
	deferred  bool
	turnedOff bool
	// gateVersion: the release the scheduled gate decided on (its window, hold and staged roll-out); run() installs only
	// that one, so a release published while the gate waited for a quiet moment waits for the next check's own gate
	gateVersion string
	// attempted: the run began to bring the release in (a download, or a --bundle unpacked); a failure from then on
	// holds the release from the update timer (root/update-failed.json, schedule.go). rootIn: its root files are in
	// place (updateRoot finished), so what failed was the app: the long hold
	attempted bool
	rootIn    bool
	// devEnvIn: this run put new files of root/dev-env-srt/ in place (devenv.go devEnvAfter)
	devEnvIn bool
	// syncOnlyRun: the scheduled gate found no release for root to install now, but the system packages' sync is
	// pending (sync.go): run installs nothing and syncs. verified: the bundle folder VerifyDir accepted ("" = none)
	syncOnlyRun bool
	verified    string
	// hooks for tests (default: the real thing)
	liveTurns func() (int, error)
	runAsSrv  func(args []string, env []string) (string, error)
	// runVersionAdmin runs app/versions/<v>'s admin.js as the server account (nil: not asked)
	runVersionAdmin func(v string, args []string, env []string) (string, error)
	restartSrv      func() error
	// prepareLauncher tells the launcher that it restarts for an update: the turns that still run end now as stopped
	// for the update (a confirmed end, never a broken connection: QA TC-338)
	prepareLauncher func(reason string)
	sleep           func(time.Duration)
	// maintenance is the server's own operation running now (a backup, a restore), "" for none (status/status.json)
	maintenance func() string
	// the AI engines (engines.go): placed and ready for the switch; engineOnlyRun: the scheduled gate found nothing for
	// root to install but an engine behind the root lock (catch-up)
	ready         []*engineWork
	engineOnlyRun bool
	// engineVersion runs `--version` of a placed engine as the engine account (bwrap, no network)
	engineVersion func(path string) (string, error)
	// restartLauncher restarts the launcher after an engine flip whose program loader changed
	restartLauncher func() error
	// launcherEngineCheck asks the launcher's engine check: the engines that failed it
	launcherEngineCheck func() (map[string]string, []string, error)
}

// errDeferred: a scheduled run left the update for later (answers kept running); nothing is an error.
var errDeferred = errors.New("deferred")

// updateTestHook replaces the parts of an update that need a real launcher and server account (tests only).
var updateTestHook func(u *updater)

func cmdUpdate(e *env, args []string) (int, error) {
	fs := flag.NewFlagSet("update", flag.ContinueOnError)
	e.flags(fs)
	version := fs.String("version", "", "update to this version (from the feed; an older one too: a roll-back); default: the channel's newest, only when it is newer than the app that runs")
	bundleFile := fs.String("bundle", "", "update from this release archive (<v>-linux-<arch>.tar.zst) instead of the feed")
	onlyRoot := fs.Bool("only-if-needs-root", false, "do nothing unless the release changes root files (the update timer)")
	scheduled := fs.Bool("scheduled", false, "the update timer: only inside the team's update window (team time zone), when it is this server's turn in a release's staged roll-out, and only when no answer runs; waits for a quiet moment instead of interrupting answers")
	asJSON := fs.Bool("json", false, "JSON output")
	maxWait := fs.Int("max-wait", -1, "seconds to wait for running turns before replacing root files or restarting the app (answers still running then stop and can be sent again); default 1800, 600 on a hosted server")
	healthWait := fs.Int("health-timeout", 180, "seconds to wait for the new version's /api/health")
	var extra multiFlag
	fs.Var(&extra, "pubkey", "extra release public key (base64 Ed25519; key rotation and tests)")
	if err := fs.Parse(args); err != nil {
		return 2, usageError{err.Error()}
	}
	if *version != "" && *bundleFile != "" {
		return 2, usageError{"--version and --bundle exclude each other"}
	}
	if *scheduled && (*version != "" || *bundleFile != "") {
		return 2, usageError{"--scheduled takes the channel's release: not with --version or --bundle"}
	}
	if *version != "" && !bundle.ValidVersion(*version) {
		return 2, usageError{"bad --version"}
	}
	if err := requireRoot(); err != nil {
		return 2, err
	}
	if err := checkBase(e.base); err != nil {
		return 1, err
	}
	start := e.now()
	res := &UpdateResult{From: currentVersion(e.base), Result: "error"}
	// record: the base is an install's, so its root/ takes this run's record (updatelast.go)
	record := false
	finish := func(code int, err error) (int, error) {
		res.DurationMs = e.now().Sub(start).Milliseconds()
		if err != nil && res.Detail == "" {
			res.Detail = err.Error()
		}
		if record {
			// every run, skipped or not, leaves when it ended and why (the app's update status shows it)
			noteLast(e, lastOf(res, e.now(), *scheduled, *onlyRoot))
		}
		if *asJSON {
			printJSON(e.stdout, res)
		} else if res.Skipped {
			fmt.Fprintf(e.stdout, "%s: nothing changed, %s stays: %s\n", res.Result, orNone(res.From), res.Detail)
		} else {
			fmt.Fprintf(e.stdout, "%s: %s -> %s (root files updated: %v, app updated: %v) %s\n", res.Result, orNone(res.From), orNone(res.To), res.RootUpdated, res.AppUpdated, res.Detail)
		}
		if !*asJSON {
			for _, n := range res.Notes {
				fmt.Fprintln(e.stdout, "note: "+n)
			}
		}
		if code != 0 && err == nil {
			err = fmt.Errorf("%s", res.Result)
		}
		return code, err
	}
	in, err := loadInstall(e)
	if err != nil {
		return finish(1, err)
	}
	record = true
	if *maxWait < 0 {
		// a hosted server's control plane gives the whole update command 1800 s (shared/src/cloud-protocol
		// tenant-commands.ts), so its wait stays the old 600 s; a self-installed server waits up to 30 minutes
		*maxWait = 1800
		if in.Hosted {
			*maxWait = 600
		}
	}
	u := &updater{e: e, in: in, keys: append(append([]string{}, bundle.ReleaseKeys...), extra...), maxWait: time.Duration(*maxWait) * time.Second,
		healthTimeout: time.Duration(*healthWait) * time.Second, arch: runtime.GOARCH, res: res, scheduled: *scheduled}
	u.liveTurns = u.launcherLiveTurns
	u.runAsSrv = u.runAsServer
	u.runVersionAdmin = u.runVersionAsServer
	u.restartSrv = u.restartServer
	u.prepareLauncher = u.launcherPrepareStop
	u.sleep = time.Sleep
	u.maintenance = u.serverMaintenance
	u.engineVersion = u.engineVersionAsAgent
	u.launcherEngineCheck = u.launcherCheck
	u.restartLauncher = func() error {
		if !u.in.Systemd || !fileExists(systemdRunDir) {
			return nil
		}
		if u.prepareLauncher != nil {
			u.prepareLauncher("update-root")
		}
		if out, err := exec.Command(u.e.systemctl, "restart", u.in.ID+"-launcher.service").CombinedOutput(); err != nil {
			return fmt.Errorf("%v %s", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	if updateTestHook != nil {
		updateTestHook(u)
	}
	defer func() {
		if u.marked {
			_ = os.Remove(e.root(updateWaitingFile))
		}
	}()
	// a hold of the release that runs here and answers is over (QA TC-334): neither the timer nor this run waits for it
	if _, note := readHold(e, in); note != "" {
		res.Notes = append(res.Notes, note)
	}
	if u.scheduled {
		// the window and a quiet moment first, without the lock: an administrator's `mycel-ctl update` meanwhile is not
		// "busy", and nothing is downloaded while answers run
		if goOn, err := u.gate(*onlyRoot); err != nil || !goOn {
			if errors.Is(err, errDeferred) {
				err = nil
			}
			if err != nil && res.Result == "ok" {
				res.Result = "error"
			}
			return finish(resultCodes[res.Result], err)
		}
	}
	unlock, err := lockUpdate(e.root(".update.lock"))
	if err != nil {
		res.Result = "busy"
		if u.scheduled {
			// an administrator's update runs now: the timer has nothing to do
			res.Result, res.Skipped, res.Detail = "ok", true, "another update is running"
			return finish(0, nil)
		}
		return finish(30, err)
	}
	defer unlock()
	// what runs now (the scheduled gate waited without the lock: an administrator may have updated meanwhile)
	res.From = currentVersion(e.base)
	err = u.run(*version, *bundleFile, *onlyRoot)
	if errors.Is(err, errDeferred) {
		err = nil
	}
	if err != nil && res.Result == "ok" {
		res.Result = "error"
	}
	switch {
	case err == nil && res.Result == "ok" && !res.Skipped && !u.deferred:
		clearDeferred(e) // any update that went through (an administrator's too): nothing waits any more
		clearFailedUpTo(e, res.To)
	case res.Result != "ok" && u.attempted && bundle.ValidVersion(res.To):
		// the release came in and then failed (an administrator's run too): the update timer leaves it for a while
		// instead of downloading it and restarting the server again at every check of the window (0.2.19 review S1)
		detail := res.Detail
		if detail == "" && err != nil {
			detail = err.Error()
		}
		if h := noteFailed(e, res.To, res.Result, detail, u.rootIn); h != nil {
			res.Notes = append(res.Notes, h.String())
		}
		if u.rootIn {
			// the root files are in and the run found its quiet moment: after the hold, the app's next try waits for
			// one again rather than the last resort. Before that the deferral keeps its time, so a failure (a download
			// the server account cut short, say) does not start the three days again.
			clearDeferred(e)
		}
	}
	return finish(resultCodes[res.Result], err)
}

// gate is the scheduled run's first part (schedule.go): inside the team's window, a release this server needs, and a
// quiet moment. false: nothing to do now (res says why).
func (u *updater) gate(onlyRoot bool) (bool, error) {
	if u.timerTurnedOff() {
		u.res.Result, u.res.Skipped, u.res.Detail = "ok", true, "automatic updates are off ("+u.in.ID+"-update.timer disabled)"
		return false, nil
	}
	s := u.readSchedule()
	now := u.e.now().In(s.loc)
	if !s.w.contains(now) {
		// no check got inside the team's window for three days (a window that falls between two checks, or a server
		// account that keeps moving the window or the zone): 03:00-05:00 in a zone root trusts (MYCEL_TEAM_TZ of
		// /etc/default/<id>, else this machine's), not in the zone the server account said. Such a run does not
		// count as a pass, so the count goes on until the team's own window lets a check in again.
		def, _ := parseWindow(defaultUpdateWindow)
		loc, zone := fallbackZone(u.in.ID)
		if since := windowPassed(u.e); u.e.now().Sub(since) >= scheduleLastResort && def.contains(u.e.now().In(loc)) {
			s = updateSchedule{w: def, loc: loc, zone: zone, installID: s.installID, note: "no check got inside the team's window (" + s.String() + ") since " + since.UTC().Format(time.RFC3339) + ", so the default"}
			now = u.e.now().In(loc)
		} else {
			u.res.Result, u.res.Skipped, u.res.Detail = "ok", true, "outside the update window "+s.String()
			return false, nil
		}
	} else {
		notePass(u.e)
	}
	feed, err := u.fetchFeed("")
	if err != nil {
		return false, err
	}
	u.res.To = feed.Version
	root := rootVersion(u.e)
	why := notNewer(feed.Version, u.res.From, root)
	if why == "" && onlyRoot && !rootJob(feed, root, u.res.From) && !heldHere(u.e, feed.Version) {
		why = "release " + feed.Version + " does not change root files, so it is left to the app's own hourly check (when its automatic updates are on; update window " + s.String() + ")"
	}
	if why == "" && feed.Version == u.res.From && root == feed.Version {
		why = "already at " + feed.Version
	}
	if why != "" {
		if half := rootUnfinished(u.e, root); len(half) > 0 {
			why += "; " + unfinishedError(half, root, feed.Version).Error()
		}
		clearDeferred(u.e)
		clearFailedUpTo(u.e, u.res.From) // a hold of a version the app has reached is over
		return u.engineOnly(why, s, now), nil
	}
	// a release that cannot open this server's database (a dev build migrated it to a higher reader level) is left
	// without a download: installing it would only end in exit 75 and a roll-back, again after every hold. It is no
	// failure, so nothing is held; a newer release that can open it goes on as usual
	if why := u.unreadable(feed.Version, feed.MinReaderRequired); why != "" {
		clearDeferred(u.e)
		return u.syncOnly(why), nil
	}
	// a release that failed here a short while ago waits (root/update-failed.json); a newer one ends the hold
	if h := readFailed(u.e); h != nil {
		switch {
		case compareVersions(feed.Version, h.Version) > 0:
			clearFailed(u.e)
		case feed.Version == h.Version && h.active(u.e.now()):
			return u.syncOnly(h.String()), nil
		}
	}
	// the staged roll-out of a stable release (rollout.go, the app's rule): this server's turn may come a day or two
	// later. Only for a release newer than the app that runs (root files catching up with the running version are not
	// held), never on a hosted server (its control plane picks), and never for an administrator's `mycel-ctl update`.
	if !u.in.Hosted && u.res.From != "" && compareVersions(feed.Version, u.res.From) > 0 {
		// an older copy of a head a hold or resume changed (root/feed-seen.json): left, so it cannot lift a hold
		fu, _ := u.feedURL()
		if older, seen := olderCopy(u.e, fu, feed); older {
			return u.syncOnly("the feed answered with an older copy of release " + feed.Version + " (a newer one, changed " + seen + ", was seen); waiting for the current one"), nil
		}
		if w := rolloutTurn(feed, installIDOf(u.in, s), serverChannel(u.e.base), u.e.now()); w.wait {
			// a deferral left by an earlier release (no quiet moment for it) must not carry its three days over to this
			// one: at this release's turn the last resort would cut answers off at the first check
			if d := readDeferred(u.e); d != nil && d.Version != feed.Version {
				clearDeferred(u.e)
			}
			return u.syncOnly(w.detail(feed.Version, s.loc)), nil
		}
	}
	u.gateVersion = feed.Version
	u.quietBy = s.w.end(now)
	if lim := now.Add(scheduleRunWait); lim.Before(u.quietBy) {
		u.quietBy = lim
	}
	if d := readDeferred(u.e); d != nil && u.e.now().Sub(d.Since) >= scheduleLastResort {
		// the last resort: the old wait, then on (answers still running then are interrupted)
		u.force, u.quietBy = true, u.e.now().Add(u.maxWait)
		u.res.Notes = append(u.res.Notes, fmt.Sprintf("a root update has waited for a quiet moment since %s: installing after at most %v even with answers running", d.Since.Format(time.RFC3339), u.maxWait))
	}
	quiet := u.waitQuiet(u.quietBy)
	if u.turnedOff {
		u.res.Result, u.res.Skipped, u.res.Detail = "ok", true, "automatic updates were turned off while it waited"
		return false, nil
	}
	if quiet || u.force {
		return true, nil
	}
	return false, u.deferUpdate(feed.Version, "before the download")
}

// timerTurnedOff: the scheduled job's timer is disabled now (`mycel-ctl auto-update off`, systemctl disable): a run
// started by hand, or one that waited while it was turned off, does nothing more.
func (u *updater) timerTurnedOff() bool {
	if !u.scheduled || !u.in.Systemd || !fileExists(systemdRunDir) {
		return false
	}
	out, _ := exec.Command(u.e.systemctl, "is-enabled", u.in.ID+"-update.timer").Output()
	return strings.TrimSpace(string(out)) == "disabled"
}

// deferUpdate ends a scheduled run that found no quiet moment (nothing changed after `when`): the next check in the
// window tries again; the first deferral's time is kept for the last resort.
func (u *updater) deferUpdate(version, when string) error {
	if u.turnedOff {
		u.res.Result, u.res.Skipped = "ok", !u.res.RootUpdated
		u.res.Detail = "automatic updates were turned off while it waited (" + when + ")"
		return errDeferred
	}
	noteDeferred(u.e, version, u.busy)
	u.deferred = true
	u.res.Result, u.res.Skipped = "ok", !u.res.RootUpdated
	what := fmt.Sprintf("%d running answer(s)", u.busy)
	if u.busyWith != "" {
		what = fmt.Sprintf("%d running answer(s) and the server's %s", u.busy, u.busyWith)
	}
	u.res.Detail = fmt.Sprintf("%s did not finish by %s (%s); the update to %s waits for a quiet moment in the update window",
		what, u.quietBy.Format("15:04 MST"), when, version)
	return errDeferred
}

// serverMaintenance is the operation the server reports in status/status.json (written every 30 s; the server
// account's file, read without following a link): a backup, a restore, an update, an export. Older or missing: "".
func (u *updater) serverMaintenance() string {
	b, err := readSmall(filepath.Join(u.e.base, "status", "status.json"), 1<<20)
	if err != nil {
		return ""
	}
	var st struct {
		WrittenAt   string  `json:"writtenAt"`
		Maintenance *string `json:"maintenance"`
	}
	if json.Unmarshal(b, &st) != nil || st.Maintenance == nil || *st.Maintenance == "" {
		return ""
	}
	at, err := time.Parse(time.RFC3339Nano, st.WrittenAt)
	if err != nil || u.e.now().Sub(at) > 2*time.Minute {
		return ""
	}
	m := *st.Maintenance
	if len(m) > 40 || strings.ContainsAny(m, "\n\r") {
		m = "maintenance"
	}
	return m
}

// lockUpdate takes BASE/root/.update.lock (flock); a second update at the same time is "busy".
func lockUpdate(p string) (func(), error) {
	f, err := os.OpenFile(p, os.O_RDWR|os.O_CREATE|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return nil, err
	}
	if err := unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		f.Close()
		return nil, fmt.Errorf("another update is running")
	}
	return func() { _ = unix.Flock(int(f.Fd()), unix.LOCK_UN); f.Close() }, nil
}

func (u *updater) run(version, bundleFile string, onlyRoot bool) error {
	work, err := u.workDir()
	if err != nil {
		return err
	}
	u.work = work
	defer os.RemoveAll(work)
	dir := filepath.Join(work, "bundle")
	// a switch of the AI engines an earlier run left unfinished (engines.go)
	u.engineReconcile()
	// the system packages last, after the root files and the app (neither waits for apt or a download), and also when
	// there was nothing to install but the list in place is not synced here (sync.go)
	defer u.syncAfter()
	// before the sync (defers run last first): install-srt.sh may install packages, and the sync's own unit uses apt too
	defer u.devEnvAfter()
	if u.syncOnlyRun || u.engineOnlyRun {
		// the gate found no release for root to install now; syncAfter syncs the list in place, and the AI engines
		// catch up with the root lock (engines.go)
		if u.engineOnlyRun {
			u.engineCatchUp()
		}
		return nil
	}
	needsRoot := true
	if bundleFile != "" {
		u.attempted = true
		if err := u.checkSpace("", 0); err != nil {
			return err
		}
		if err := extractBundle(bundleFile, dir); err != nil {
			u.res.Result = "verify_failed"
			return err
		}
	} else {
		feed, err := u.fetchFeed(version)
		if err != nil {
			return err
		}
		u.res.To, needsRoot = feed.Version, rootJob(feed, rootVersion(u.e), u.res.From) || heldHere(u.e, feed.Version)
		if u.scheduled && u.gateVersion != "" && feed.Version != u.gateVersion {
			u.res.Result, u.res.Skipped, u.res.Detail = "ok", true, "the feed moved from "+u.gateVersion+" to "+feed.Version+" while this run waited for a quiet moment; the next check decides on "+feed.Version
			return nil
		}
		// root files half replaced (an update that stopped, from a kit newer than the feed say): the release that would
		// be skipped here cannot finish them, so an administrator's run says so instead of "already at" (QA TC-340
		// retest). The update timer skips as before (its gate adds the reason): it would fail at every check.
		skip := func(why string) error {
			if half := rootUnfinished(u.e, rootVersion(u.e)); len(half) > 0 && !u.scheduled {
				return unfinishedError(half, rootVersion(u.e), feed.Version)
			}
			u.res.Result, u.res.Skipped, u.res.Detail = "ok", true, why
			return nil
		}
		if version == "" {
			if why := notNewer(feed.Version, u.res.From, rootVersion(u.e)); why != "" {
				return skip(why)
			}
		}
		if onlyRoot && !needsRoot {
			return skip("release " + feed.Version + " does not change root files, so it is left to the app's own hourly check (when its automatic updates are on)")
		}
		if feed.Version == u.res.From && rootVersion(u.e) == feed.Version {
			u.retireNow()
			if err := skip("already at " + feed.Version); err != nil {
				return err
			}
			// the AI engines may still be behind the root lock (the first update with engine updates ran the older
			// mycel-ctl; install-linux.sh update without --engine; a retry): they catch up
			u.engineCatchUp()
			return nil
		}
		// the publisher paused the release (rollout.go hold; the held head also names it as its own minFrom, which holds
		// the timers that do not know hold): not installed until it resumes, by the timer or by hand. A server that
		// already runs it may finish its root files.
		if feed.Rollout != nil && feed.Rollout.Hold != nil && (u.res.From == "" || compareVersions(feed.Version, u.res.From) > 0) {
			return fmt.Errorf("the publisher paused release %s (since %s); it is not installed until the roll-out resumes", feed.Version, feed.Rollout.Hold.At)
		}
		if feed.MinFrom != "" && u.res.From != "" && compareVersions(u.res.From, feed.MinFrom) < 0 {
			return fmt.Errorf("%s cannot update to %s by itself (needs %s or newer first)", u.res.From, feed.Version, feed.MinFrom)
		}
		// a release that cannot open the database (readerlevel.go): the channel's is left (the timer, a plain update);
		// one an administrator asked for by --version is refused, nothing downloaded or replaced
		if why := u.unreadable(feed.Version, feed.MinReaderRequired); why != "" {
			if version != "" {
				return fmt.Errorf("%s", unreadableByHand(why))
			}
			return skip(why)
		}
		u.attempted = true
		if err := u.download(feed, dir); err != nil {
			return err
		}
	}
	m, err := bundle.VerifyDir(dir, "", bundle.Options{Keys: u.keys, AllowUnsigned: u.in.AllowUnsigned})
	if err != nil {
		u.res.Result = "verify_failed"
		return err
	}
	u.verified = dir // its bin/bun may read the list as root (syncAfter); never a folder that did not verify
	if version != "" && m.Version != version {
		u.res.Result = "verify_failed"
		return fmt.Errorf("the bundle is version %s, not %s", m.Version, version)
	}
	u.res.To = m.Version
	// the bundle's own reader level, before any root file is replaced: a --bundle, and a feed without minReaderRequired
	if why := u.unreadable(m.Version, readerLevel(dir)); why != "" {
		// nothing was replaced: not a failed try of the release (no root/update-failed.json hold)
		u.attempted = false
		if version != "" || bundleFile != "" {
			return fmt.Errorf("%s", unreadableByHand(why))
		}
		u.res.Result, u.res.Skipped, u.res.Detail = "ok", true, why
		return nil
	}
	// the AI engines of this release, staged and placed while the server runs (engines.go): from the verified bundle's
	// root copy of the lock when its root files replace root's, else root's own
	if m.Version != u.res.From {
		lockP, catP := u.e.root(enginesLockFile), u.e.root(codexCatalogFile)
		if rv := rootVersion(u.e); rv == "" || compareVersions(rv, m.Version) <= 0 {
			lockP, catP = filepath.Join(dir, "root", enginesLockFile), filepath.Join(dir, "root", codexCatalogFile)
		}
		u.enginesPrepare(lockP, catP)
	}
	if err := u.updateRoot(dir, m.Version); err != nil {
		return err
	}
	u.rootIn = true
	if onlyRoot && !u.res.RootUpdated && bundleFile != "" {
		u.res.Result, u.res.Skipped, u.res.Detail = "ok", true, "the release changes no root files"
		return nil
	}
	if m.Version == u.res.From {
		u.retireNow()
		u.res.Result = "ok"
		u.engineCatchUp()
		return nil
	}
	err = u.updateApp(dir, m.Version)
	switch {
	case u.res.Result == "ok" && err == nil && u.res.AppUpdated:
		u.enginesSettle("ok", "", true)
	case u.res.Result == "rolled_back":
		// the bootstrap put the links back with the app (mycel-bootstrap alignEngines); recorded here
		u.enginesSettle("rolled_back", "the app went back: "+u.res.Detail, true)
	}
	u.ready = nil
	return err
}

// unfinishedError: root files (half) are not those of root/VERSION (root) and the release the feed names (feed) is no
// newer, so this run cannot finish them.
func unfinishedError(half []string, root, feed string) error {
	return fmt.Errorf("an update did not finish: some root files (%s) are not those of %s, the version in root/VERSION, and the feed's release %s does not replace them. %s", strings.Join(half, ", "), orNone(root), feed, rerunHint)
}

// lastOldUpdater is the last release whose updaters (the app's own and mycel-ctl) read only the feed's needsRoot and
// whose admin.js has no `update-window` (rootSince and the windowed update timer came with 0.2.19).
const lastOldUpdater = "0.2.18"

// rootNeeded: does this server need the release's root files? rootSince names the oldest release with this release's
// root files, so root/VERSION older than it (or missing, or not a version) needs them; one at rootSince or newer has
// them. needsRoot only compared with the releases at the channel heads when it was published, which a server that
// skipped a release can miss (update audit P4: 0.2.17 root files, a 0.2.18 that changed them, a 0.2.19 that did not),
// and in a feed with rootSince it is the flag for 0.2.18 and older (true while rootSince is newer than 0.2.18), so it
// is not read here. A feed without rootSince (published before 0.2.19) keeps the old meaning. The same rule as
// server/src/system/update.ts releaseNeedsRoot.
func rootNeeded(f *ReleaseFeed, root string) bool {
	if f.RootSince == "" {
		return f.NeedsRoot
	}
	if !bundle.ValidVersion(f.RootSince) || root == "" || !bundle.ValidVersion(root) {
		return true
	}
	return compareVersions(root, f.RootSince) < 0
}

// rootJob: is the release the root update timer's (--only-if-needs-root)? Its root files are needed here, or the app
// that runs is 0.2.18 or older (a server whose app the bootstrap rolled back to one, 0.2.19 review S3) and reads only
// needsRoot: it refuses a release with needsRoot, so root installs it, the root files already in place (and so when
// no app/current is there to take it).
// A pending sync of the system packages (sync.go) is not part of it: a release the app takes by itself stays the app's
// (two updaters switching versions would garble state.json's previous), and the timer syncs beside it (syncOnly).
func rootJob(f *ReleaseFeed, root, app string) bool {
	return rootNeeded(f, root) || f.NeedsRoot && (app == "" || compareVersions(app, lastOldUpdater) <= 0)
}

// heldHere: root's update of version failed here (root/update-failed.json, the hold over or not). The timer tries it
// again itself after the hold, also when the root files are in place and the app could take it: the app's own
// updater leaves such a release to root (server/src/system/update-job.ts autoUpdateDecision rootHold), so one
// back-off decides when it comes again.
func heldHere(e *env, version string) bool {
	h := readFailed(e)
	return h != nil && h.Version == version
}

// notNewer says why the channel's newest release (an update without --version: the update timer, a plain
// `mycel-ctl update`) is not installed, or "" to go on. Like the app's own updater (server/src/system/update.ts
// status, update-job.ts autoUpdateDecision), it must be newer than the version that runs: a pre-release or a test
// build newer than the channel stays when the feed still names an older release. The same version is skipped too,
// unless root files are older than it or root/VERSION is missing (the app came to it without them): then only the
// root files catch up. --version and --bundle are an admin's explicit choice (a roll-back too) and are not checked:
// root files newer than the release stay anyway (updateRoot), and the app goes to the version asked for.
func notNewer(feed, app, root string) string {
	if app == "" {
		return "" // no app/current: nothing runs that a downgrade could replace
	}
	switch c := compareVersions(feed, app); {
	case c < 0:
		return fmt.Sprintf("the feed's release %s is older than the installed %s, not installed (to go back to it, run `mycel-ctl update --version %s`)", feed, app, feed)
	case c == 0 && root != "" && compareVersions(root, feed) >= 0:
		if root != feed {
			return "already at " + feed + " (root files " + root + ")"
		}
		return "already at " + feed
	}
	return ""
}

// workDir is a fresh folder under BASE/.install-tmp (root 700; the installer and mycel-ctl share it). An update-*
// folder already there was left by an update that was killed before its deferred RemoveAll (a downloaded archive and
// the unpacked bundle, about 600 MB): the caller holds root/.update.lock, so no other update can be using it, and
// it is removed first (RemoveAll does not follow links; nobody but root can write this folder anyway).
func (u *updater) workDir() (string, error) {
	t := filepath.Join(u.e.base, ".install-tmp")
	if err := os.Mkdir(t, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return "", err
	}
	var st syscall.Stat_t
	if err := syscall.Lstat(t, &st); err != nil || st.Mode&syscall.S_IFMT != syscall.S_IFDIR || int(st.Uid) != rootUID || st.Mode&0o077 != 0 {
		return "", fmt.Errorf("%s must be a root-only folder (700)", t)
	}
	if ents, err := os.ReadDir(t); err == nil {
		for _, d := range ents {
			if !strings.HasPrefix(d.Name(), "update-") {
				continue
			}
			if err := os.RemoveAll(filepath.Join(t, d.Name())); err != nil {
				u.res.Notes = append(u.res.Notes, "could not remove a folder an earlier update left: "+err.Error())
			} else {
				u.res.Notes = append(u.res.Notes, "removed "+d.Name()+", left in .install-tmp by an earlier update that did not finish")
			}
		}
	}
	return os.MkdirTemp(t, "update-")
}

// ---------- feed ----------

type serverJSON struct {
	Update struct {
		Channel string  `json:"channel"`
		FeedURL *string `json:"feedUrl"`
	} `json:"update"`
}

func (u *updater) feedURL() (string, error) {
	b, err := os.ReadFile(filepath.Join(u.e.base, "config", "server.json"))
	if err != nil {
		return "", err
	}
	var c serverJSON
	if err := json.Unmarshal(b, &c); err != nil {
		return "", fmt.Errorf("server.json: %v", err)
	}
	if c.Update.FeedURL == nil || *c.Update.FeedURL == "" {
		return "", fmt.Errorf("no update feed configured (server.json update.feedUrl)")
	}
	return *c.Update.FeedURL, nil
}

// allowedURL: https, or plain http to this machine (tests with a local feed).
func allowedURL(raw string) error {
	x, err := url.Parse(raw)
	if err != nil || x.User != nil {
		return fmt.Errorf("bad URL %q", raw)
	}
	if x.Scheme == "https" {
		return nil
	}
	if x.Scheme == "http" {
		if ip := net.ParseIP(x.Hostname()); ip != nil && ip.IsLoopback() {
			return nil
		}
	}
	return fmt.Errorf("URL must be https: %s", raw)
}

var httpClient = &http.Client{
	Timeout: 30 * time.Minute,
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 5 || allowedURL(req.URL.String()) != nil {
			return fmt.Errorf("redirect refused")
		}
		return nil
	},
}

func fetchSmall(raw string, max int64) ([]byte, error) {
	if err := allowedURL(raw); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", raw, nil)
	r, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return nil, fmt.Errorf("%s: HTTP %d", raw, r.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, max+1))
	if int64(len(b)) > max {
		return nil, fmt.Errorf("%s: too large", raw)
	}
	return b, err
}

// fetchFeed reads the channel feed (or, for an older --version, <feed folder>/<version>/release.json) and its .sig,
// signed with a release key; returns the verified feed.
func (u *updater) fetchFeed(version string) (*ReleaseFeed, error) {
	fu, err := u.feedURL()
	if err != nil {
		return nil, err
	}
	feed, err := u.signedFeed(fu)
	if err != nil {
		return nil, err
	}
	if version != "" && feed.Version != version {
		x, _ := url.Parse(fu)
		x.Path = path.Join(path.Dir(x.Path), version, "release.json")
		if feed, err = u.signedFeed(x.String()); err != nil {
			return nil, err
		}
		if feed.Version != version {
			return nil, fmt.Errorf("release.json of %s says %s", version, feed.Version)
		}
	}
	return feed, nil
}

func (u *updater) signedFeed(raw string) (*ReleaseFeed, error) {
	body, err := fetchSmall(raw, 1<<20)
	if err != nil {
		return nil, err
	}
	sig, err := fetchSmall(raw+".sig", 4<<10)
	if err != nil {
		return nil, err
	}
	if err := bundle.VerifySig(body, sig, u.keys); err != nil {
		u.res.Result = "verify_failed"
		return nil, err
	}
	var f ReleaseFeed
	if err := json.Unmarshal(body, &f); err != nil || !bundle.ValidVersion(f.Version) {
		u.res.Result = "verify_failed"
		return nil, fmt.Errorf("release feed unreadable")
	}
	return &f, nil
}

// download fetches this machine's bundle of the feed (size and sha256 from the signed feed) and unpacks it.
func (u *updater) download(f *ReleaseFeed, dir string) error {
	for _, b := range f.Bundles {
		if b.OS != "linux" || b.Arch != u.arch {
			continue
		}
		if err := allowedURL(b.URL); err != nil {
			return err
		}
		if err := u.checkSpace(f.Version, b.Size); err != nil {
			return err
		}
		file := filepath.Join(u.work, "bundle.tar.zst")
		out, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, 0o600)
		if err != nil {
			return err
		}
		r, err := httpClient.Get(b.URL)
		if err != nil {
			out.Close()
			return err
		}
		h := sha256.New()
		n, cerr := io.Copy(io.MultiWriter(out, h), io.LimitReader(r.Body, b.Size+1))
		r.Body.Close()
		if err := out.Close(); cerr == nil {
			cerr = err
		}
		if r.StatusCode != 200 {
			return fmt.Errorf("download: HTTP %d", r.StatusCode)
		}
		if cerr != nil {
			return cerr
		}
		if n != b.Size || hex.EncodeToString(h.Sum(nil)) != b.Sha256 {
			u.res.Result = "verify_failed"
			return fmt.Errorf("download does not match the release hash")
		}
		if err := extractBundle(file, dir); err != nil {
			u.res.Result = "verify_failed"
			return err
		}
		return nil
	}
	return fmt.Errorf("release %s has no bundle for linux-%s", f.Version, u.arch)
}

// ---------- free space (QA TC-339) ----------

// spaceMargin is left free after an update: the server, the database and the team folder go on writing.
const spaceMargin = 256 << 20

// spaceNeeded is about what an update writes on the install's disk: the archive it downloads (0 for --bundle, which
// is on disk already), the archive unpacked in .install-tmp and that copy in app/versions (each about the size of the
// version that runs now, or three times the archive when that is larger), the copy of the database the new version
// makes before it migrates (db: the size of data/app.db, as install-linux.sh counts it), and a margin.
func spaceNeeded(archive, current, db int64) uint64 {
	unpacked := current
	if 3*archive > unpacked {
		unpacked = 3 * archive
	}
	return uint64(archive + 2*unpacked + db + spaceMargin)
}

// treeSize: the bytes of the regular files under dir (links are not followed); 0 when it cannot be read.
func treeSize(dir string) int64 {
	var n int64
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if i, e := d.Info(); e == nil {
				n += i.Size()
			}
		}
		return nil
	})
	return n
}

func gib(b uint64) string { return fmt.Sprintf("%.1f GB", float64(b)/(1<<30)) }

// checkSpace refuses an update that would not fit before anything is downloaded or changed, saying how much it needs:
// a full disk used to end in a bare "no space left on device" from the download or the copy.
func (u *updater) checkSpace(version string, archive int64) error {
	_, free, _, err := diskUsage(u.e.base)
	if err != nil {
		return nil // unknown: the update says what failed, as before
	}
	cur := int64(0)
	if v := currentVersion(u.e.base); v != "" {
		cur = treeSize(filepath.Join(u.e.base, "app", "versions", v))
	}
	var db int64
	if st, err := os.Lstat(filepath.Join(u.e.base, "data", "app.db")); err == nil && st.Mode().IsRegular() {
		db = st.Size()
	}
	need := spaceNeeded(archive, cur, db)
	if free >= need {
		return nil
	}
	return spaceError(u.e.base, version, need, free)
}

func spaceError(base, version string, need, free uint64) error {
	what := "the update"
	if version != "" {
		what = version
	}
	return fmt.Errorf("not enough free space for %s on the disk of %s: it needs about %s free, it has %s; nothing was changed. Free some space (old backups in Admin > System > Backups, apt's cache: sudo apt-get clean) and run it again", what, base, gib(need), gib(free))
}

// ---------- root files ----------

// ctlProgram is root's mycel-ctl. Updates replace it before the other root files (rootDiff, install-linux.sh): a reset
// after any of them changed then leaves the new mycel-ctl, whose `status` says "AN UPDATE DID NOT FINISH" and whose
// `update` does not answer "already at" (QA TC-340 retest: 0.4.0's mycel-ctl has neither). The new mycel-ctl with the
// old other root files is a state updates always had (the old walk put it before the launcher, the sandbox helper and
// the unit templates, and a kit older than root/VERSION keeps newer root files): the units on disk call only
// `firewall apply` and `update --only-if-needs-root --scheduled`, and units are rendered only after every file is in.
const ctlProgram = "mycel-ctl"

// rootDiff lists the files of the bundle's root/ that differ from <base>/root (relative paths): mycel-ctl first
// (ctlProgram), then the others in name order.
func rootDiff(bundleRoot, installed string) ([]string, error) {
	var diff []string
	err := filepath.WalkDir(bundleRoot, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.Type().IsRegular() {
			return nil
		}
		rel, _ := filepath.Rel(bundleRoot, p)
		want, _, err := bundle.HashFile(p)
		if err != nil {
			return err
		}
		have, _, herr := bundle.HashFile(filepath.Join(installed, rel))
		if herr != nil || have != want {
			diff = append(diff, rel)
		}
		return nil
	})
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	for i, rel := range diff {
		if rel == ctlProgram {
			copy(diff[1:i+1], diff[:i])
			diff[0] = ctlProgram
			break
		}
	}
	return diff, err
}

// updateRoot replaces changed root files (spec 3.6.5 step 3): staged in root/.new (copied, then the copies' hashes
// checked again: the bundle folder is only root's, but the check is cheap), installed after the running turns end
// (at most --max-wait), then units, firewall and launcher are refreshed. Root files newer than the bundle stay.
func (u *updater) updateRoot(dir, v string) error {
	if rv := rootVersion(u.e); rv != "" && compareVersions(rv, v) > 0 {
		u.res.Notes = append(u.res.Notes, "root files "+rv+" are newer than "+v+"; kept")
		return nil
	}
	src := filepath.Join(dir, "root")
	diff, err := rootDiff(src, u.e.root())
	if err != nil {
		return err
	}
	// root/<rel> -> its source in the verified bundle: the bundle's root/ files, and root's own copies of the programs
	// safe operations 1A run (safeops.go safeOpsCopies; the app's copies belong to the server account)
	from := map[string]string{}
	for _, rel := range diff {
		from[rel] = filepath.Join(src, rel)
	}
	for _, c := range safeOpsCopies {
		bsrc := filepath.Join(dir, filepath.FromSlash(c.Rel))
		if _, err := os.Lstat(bsrc); err != nil {
			continue // a bundle without it (tests, an older layout): the copy stays as it is
		}
		want, _, err := bundle.HashFile(bsrc)
		if err != nil {
			return err
		}
		rel := filepath.Join("safe-ops", c.Name)
		if have, _, err := bundle.HashFile(u.e.root(rel)); err != nil || have != want {
			diff = append(diff, rel)
			from[rel] = bsrc
		}
	}
	systemd := u.in.Systemd && fileExists(systemdRunDir)
	if len(diff) == 0 {
		// root files already those of v: say so (rootNeeded compares root/VERSION with the feed's rootSince, and a server
		// whose files are right would otherwise be sent here again by every check)
		if rv := rootVersion(u.e); rv == "" || compareVersions(rv, v) < 0 {
			if err := writeRootFile(u.e.root("VERSION"), []byte(v+"\n"), 0o644); err != nil {
				return err
			}
			u.res.Notes = append(u.res.Notes, "root files already match "+v+": root/VERSION is "+v+" now")
		}
		return u.syncUnits(systemd, false)
	}
	stage := u.e.root(".new")
	if err := os.RemoveAll(stage); err != nil {
		return err
	}
	if err := os.Mkdir(stage, 0o700); err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	for _, rel := range diff {
		if err := copyFile(from[rel], filepath.Join(stage, rel)); err != nil {
			return err
		}
		want, _, _ := bundle.HashFile(from[rel])
		got, _, err := bundle.HashFile(filepath.Join(stage, rel))
		if err != nil || got != want {
			u.res.Result = "verify_failed"
			return fmt.Errorf("copy of root/%s changed", rel)
		}
	}
	if !u.waitForTurns() {
		return u.deferUpdate(v, "root files not replaced")
	}
	units := false
	for _, rel := range diff {
		dest := u.e.root(rel)
		if err := mkdirAll755(filepath.Dir(dest)); err != nil {
			return err
		}
		if filepath.Dir(rel) == "safe-ops" {
			// the server account runs these: root/safe-ops is 755 whatever the umask of a `sudo mycel-ctl update`
			if _, err := ensureSafeOpsDir(u.e); err != nil {
				return err
			}
		}
		if err := os.Rename(filepath.Join(stage, rel), dest); err != nil {
			return err
		}
		if strings.HasPrefix(rel, "systemd/") {
			units = true
		}
		if strings.HasPrefix(rel, devEnvRootDir+"/") {
			u.devEnvIn = true
		}
	}
	if err := writeRootFile(u.e.root("VERSION"), []byte(v+"\n"), 0o644); err != nil {
		return err
	}
	u.res.RootUpdated = true
	if err := u.syncUnits(systemd, units); err != nil {
		return err
	}
	if _, err := firewallApply(u.e); err != nil {
		return fmt.Errorf("firewall: %v", err)
	}
	if systemd {
		// the answers that still run after the wait end as stopped for the update, with their end confirmed, before the
		// restart cuts the launcher's connections (the server then says so and gives their turn slots back)
		if u.prepareLauncher != nil {
			// "update-root": the app stays (the server is not restarted next), so its queue need not wait for the switch
			reason := "update"
			if v == u.res.From {
				reason = "update-root"
			}
			u.prepareLauncher(reason)
		}
		if out, err := exec.Command(u.e.systemctl, "restart", u.in.ID+"-launcher.service").CombinedOutput(); err != nil {
			return fmt.Errorf("restart launcher: %v %s", err, out)
		}
	} else {
		u.res.Notes = append(u.res.Notes, "no systemd: restart `mycel-ctl supervise` to run the new root files")
	}
	return nil
}

// The box runner of the dev environment is gone (docs/DECISIONS.md "Dev environment: box runner removed, srt only"). A
// server where scripts/dev-env/install-trial.sh ran (up to v0.5.0-beta.1) still has its root service, the boxes it
// started (rootless podman as mycel-devbox, with mounts of project folders), the drop-in that turned the box on for the
// team server, and root/mycel-boxd from the kit. This step stops the service and the boxes, takes away the mounts, the
// unit, the drop-in and the program, so the server does not run with MYCEL_DEV_ENV=1 and no srt and no box keeps
// writing project folders. The box state (the mycel-devbox account, the box volumes, the podman storage) stays: a
// delete through a mount that is still there deletes team files, so the note says where it is and how to remove it.
// Every step is a note, never a failure.
//
// It runs in two places: before the server restarts on the new version (updateApp), and when the server already runs
// this version (retireNow). The second one is for the first update to this release: the mycel-ctl that runs it is the
// one of the older version, which has no such step.
const (
	retiredBoxProgram = "mycel-boxd"
	retiredBoxUnit    = "mycel-boxd.service"
	retiredBoxUser    = "mycel-devbox"
)

// retiredBoxState: the folders that install-trial.sh made, for the note. retiredBoxMounts: where its mounts were.
// Variables for the tests.
var (
	retiredBoxState = func(base string) []string {
		return []string{filepath.Join(base, "boxd"), filepath.Join(base, "boxd-storage"), "/var/lib/mycel-boxd", "/var/lib/mycel-boxd-trial", "/home/" + retiredBoxUser}
	}
	retiredBoxMounts = func(base string) []string {
		return []string{filepath.Join(base, "boxd"), filepath.Join(base, "boxd-storage"), "/var/lib/mycel-boxd", "/run/mycel-boxd"}
	}
	mountInfo = "/proc/self/mountinfo"
)

// mountsUnder lists the mount points below (or at) these folders, deepest first. mountinfo escapes space, tab, newline
// and backslash as octal.
func mountsUnder(roots []string) []string {
	b, err := os.ReadFile(mountInfo)
	if err != nil {
		return nil
	}
	var out []string
	for _, l := range strings.Split(string(b), "\n") {
		f := strings.Fields(l)
		if len(f) < 5 {
			continue
		}
		mp := f[4]
		for _, esc := range []struct{ from, to string }{{`\040`, " "}, {`\011`, "\t"}, {`\012`, "\n"}, {`\134`, `\`}} {
			mp = strings.ReplaceAll(mp, esc.from, esc.to)
		}
		for _, r := range roots {
			if mp == r || strings.HasPrefix(mp, r+"/") {
				out = append(out, mp)
				break
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return len(out[i]) > len(out[j]) })
	return out
}

// stopBoxes ends the boxes of the box account (they run in its own systemd session, not in the service) and takes
// away the box mounts. A mount that stays is a note: nothing is deleted below it.
func (u *updater) stopBoxes() {
	if acct, err := lookupAccount(retiredBoxUser); err == nil {
		rundir := fmt.Sprintf("/run/user/%d", acct.uid)
		if out, err := exec.Command("runuser", "-u", retiredBoxUser, "--", "env", "XDG_RUNTIME_DIR="+rundir, "podman", "rm", "-af", "-t", "5").CombinedOutput(); err != nil {
			u.res.Notes = append(u.res.Notes, fmt.Sprintf("the boxes of %s did not stop: %v %s", retiredBoxUser, err, strings.TrimSpace(string(out))))
		}
	}
	roots := retiredBoxMounts(u.e.base)
	for _, m := range mountsUnder(roots) {
		if err := unix.Unmount(m, 0); err != nil {
			_ = unix.Unmount(m, unix.MNT_DETACH)
		}
	}
	if left := mountsUnder(roots); len(left) > 0 {
		u.res.Notes = append(u.res.Notes, "box mounts are still there: "+strings.Join(left, ", ")+". Do not delete below them; reboot, then remove the box state")
	}
}

// retireBoxRunner says whether the team server must restart (its drop-in went). Nothing to do on a server where
// install-trial.sh never ran, which is almost every server.
func (u *updater) retireBoxRunner(systemd bool) bool {
	reload, restart := false, false
	unit := filepath.Join(systemdUnitDir, retiredBoxUnit)
	if systemd && fileExists(unit) {
		if out, err := exec.Command(u.e.systemctl, "disable", "--now", retiredBoxUnit).CombinedOutput(); err != nil {
			u.res.Notes = append(u.res.Notes, fmt.Sprintf("%s did not stop: %v %s", retiredBoxUnit, err, strings.TrimSpace(string(out))))
		}
		u.stopBoxes()
		if err := os.Remove(unit); err != nil {
			u.res.Notes = append(u.res.Notes, "cannot remove "+unit+": "+err.Error())
		} else {
			reload = true
			u.res.Notes = append(u.res.Notes, "the box runner of the dev environment is removed: "+retiredBoxUnit+" and its boxes are stopped and its unit file is gone")
		}
	}
	// the drop-in is the box trial's when it names the box socket and not the srt runner (install-srt.sh writes the
	// same file with MYCEL_DEV_ENV_RUNNER=srt, and uninstall-srt.sh knows its own file by that line)
	dropin := filepath.Join(systemdUnitDir, u.in.ID+"-server.service.d", "dev-env.conf")
	if b, err := os.ReadFile(dropin); err == nil && strings.Contains(string(b), "MYCEL_BOXD_SOCK") && !strings.Contains(string(b), "MYCEL_DEV_ENV_RUNNER=srt") {
		if err := os.Remove(dropin); err != nil {
			u.res.Notes = append(u.res.Notes, "cannot remove "+dropin+": "+err.Error())
		} else {
			reload, restart = true, true
			_ = os.Remove(filepath.Dir(dropin)) // only when empty
			u.res.Notes = append(u.res.Notes, "the dev environment is off: "+dropin+" turned on the removed box runner. To use the dev environment, install srt: scripts/dev-env/srt/install-srt.sh")
		}
	}
	if reload {
		if out, err := exec.Command(u.e.systemctl, "daemon-reload").CombinedOutput(); err != nil {
			u.res.Notes = append(u.res.Notes, fmt.Sprintf("daemon-reload failed: %v %s", err, strings.TrimSpace(string(out))))
		}
		_ = exec.Command(u.e.systemctl, "reset-failed", retiredBoxUnit).Run()
	}
	// /usr/local/sbin: only an older install-trial.sh put the program there
	for _, prog := range []string{u.e.root(retiredBoxProgram), "/usr/local/sbin/" + retiredBoxProgram} {
		if fileExists(prog) && (reload || prog == u.e.root(retiredBoxProgram)) {
			if err := os.Remove(prog); err != nil {
				u.res.Notes = append(u.res.Notes, "cannot remove "+prog+": "+err.Error())
			}
		}
	}
	if !reload {
		return restart
	}
	var left []string
	for _, p := range retiredBoxState(u.e.base) {
		if fileExists(p) {
			left = append(left, p)
		}
	}
	if len(left) > 0 {
		u.res.Notes = append(u.res.Notes, "the box state stays: "+strings.Join(left, ", ")+" (and the account "+retiredBoxUser+"). docs/INSTALL-LINUX.md \"Removed: the box runner\" says how to remove it")
	}
	return restart
}

// retireNow: the server runs this version already (the first update to it ran an older mycel-ctl). The retire step,
// and a restart of the team server when its drop-in went. The update timer waits for a quiet moment first; an
// administrator's run does not.
func (u *updater) retireNow() {
	if !u.in.Systemd || !fileExists(systemdRunDir) || !u.retireBoxRunner(true) {
		return
	}
	if u.scheduled && !u.waitForTurns() {
		u.res.Notes = append(u.res.Notes, "the team server restarts at the next quiet check: until then it runs with the old drop-in")
		return
	}
	if err := u.restartSrv(); err != nil {
		u.res.Notes = append(u.res.Notes, "the team server did not restart: "+err.Error()+". Run `sudo systemctl restart "+u.in.ID+"-server`")
		return
	}
	u.res.Notes = append(u.res.Notes, "the team server restarted without the box drop-in")
}

// syncUnits renders the units from root/systemd and root/install.json on every update (not only when a template
// changed), so units an older tool left disagreeing with install.json (--allow-unsigned, update audit P3) are right
// again; daemon-reload when anything changed (or the templates did).
func (u *updater) syncUnits(systemd, templates bool) error {
	if !systemd {
		return nil
	}
	_, changed, err := renderUnits(u.in, u.e.root("systemd"), systemdUnitDir)
	if err != nil {
		return fmt.Errorf("units: %v", err)
	}
	if changed || templates {
		if out, err := exec.Command(u.e.systemctl, "daemon-reload").CombinedOutput(); err != nil {
			return fmt.Errorf("daemon-reload: %v %s", err, out)
		}
	}
	return nil
}

// copyFile copies a root file: executables 0755, the rest 0644, owner root (the process's own).
func copyFile(src, dest string) error {
	st, err := os.Lstat(src)
	if err != nil {
		return err
	}
	if !st.Mode().IsRegular() {
		return fmt.Errorf("%s is not a regular file", src)
	}
	mode := os.FileMode(0o644)
	if st.Mode()&0o111 != 0 {
		mode = 0o755
	}
	if err := mkdirAll755(filepath.Dir(dest)); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dest, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, mode)
	if err != nil {
		return err
	}
	_, cerr := io.Copy(out, in)
	if err := out.Close(); cerr == nil {
		cerr = err
	}
	if cerr == nil {
		cerr = os.Chmod(dest, mode)
	}
	return cerr
}

// waitForTurns waits until the launcher runs no turn before a restart. An administrator's update waits at most
// maxWait and says so while answers run; turns still running then end as stopped for the update (prepareLauncher)
// when the launcher restarts (the server is not told to stop taking turns, spec 3.6.5). A scheduled run waits until
// quietBy and then gives up (false) instead, unless force.
func (u *updater) waitForTurns() bool {
	if !u.scheduled {
		if u.adminUntil.IsZero() {
			u.adminUntil = u.e.now().Add(u.maxWait)
		}
		u.say = true
		defer func() { u.say = false }()
		u.waitQuiet(u.adminUntil)
		return true
	}
	return (u.waitQuiet(u.quietBy) || u.force) && !u.turnedOff
}

// waitQuiet asks the launcher until it runs no turn and the server runs no maintenance (true) or the deadline passes
// (false; u.busy and u.busyWith are the last answers).
func (u *updater) waitQuiet(deadline time.Time) bool {
	// root/update-waiting.json from now until the run ends (cmdUpdate removes it): while the update waits the server
	// starts no scheduled run and no foreground command that could not end before the deadline; once the wait is over
	// its `until` is now, as the restart follows. Not for the update timer's run looking for a quiet moment (it never
	// cuts an answer and may look for an hour), only for its last resort
	if (!u.scheduled || u.force) && markUpdateWaiting(u.e, u.e.now(), deadline) == nil {
		u.marked = true
		defer func() { _ = markUpdateWaiting(u.e, u.e.now(), u.e.now()) }()
	}
	for i := 0; ; i++ {
		if i > 0 && i%12 == 0 && u.timerTurnedOff() { // about once a minute
			u.turnedOff = true
			return false
		}
		n, err := u.liveTurns()
		m := ""
		if u.maintenance != nil {
			m = u.maintenance()
		}
		if err == nil && n == 0 && m == "" {
			return true
		}
		if u.say && err == nil && (n != u.busy || m != u.busyWith || i == 0) {
			// an administrator's update: what it waits for, on stderr (stdout stays the result, also with --json)
			left := deadline.Sub(u.e.now()).Round(time.Second)
			if m != "" {
				fmt.Fprintf(u.e.stderr, "waiting for %d running answer(s) and the server's %s to end (at most %s more)\n", n, m, left)
			} else {
				fmt.Fprintf(u.e.stderr, "waiting for %d running answer(s) to end (at most %s more); answers still running then stop and can be sent again\n", n, left)
			}
		}
		u.busy, u.busyWith = n, m
		if !u.e.now().Before(deadline) {
			return false
		}
		u.sleep(schedulePoll)
	}
}

// updateWaitingFile (root/, read by the server account like root/VERSION): an update waits for running work to end
// before the server restarts, until `until`. Removed when the run ends; the server ignores one 15 minutes past its
// until (a run killed meanwhile).
const updateWaitingFile = "update-waiting.json"

func markUpdateWaiting(e *env, now, until time.Time) error {
	b, _ := json.Marshal(map[string]string{"since": now.UTC().Format(time.RFC3339), "until": until.UTC().Format(time.RFC3339)})
	return writeRootFile(e.root(updateWaitingFile), append(b, '\n'), 0o644)
}

// launcherLiveTurns asks the launcher how many turns run. The launcher answers only the server account (peer
// check), so mycel-ctl runs itself once as that account (launcher-status-as-server). Without an answer (an older
// launcher, or none running) it counts the engine account's processes besides the launcher instead.
func (u *updater) launcherLiveTurns() (int, error) {
	if srv, err := lookupAccount(u.in.ServerUser); err == nil {
		self, _ := os.Executable()
		cmd := exec.Command(self, "launcher-status-as-server", "--sock", filepath.Join(u.e.base, "run-launcher", "launcher.sock"))
		cmd.Env = []string{"PATH=/usr/bin:/bin"}
		cmd.Dir = "/"
		cmd.SysProcAttr = &syscall.SysProcAttr{Credential: &syscall.Credential{Uid: uint32(srv.uid), Gid: uint32(srv.gid), Groups: []uint32{}}}
		if out, err := cmd.Output(); err == nil {
			var st struct {
				Ev        string `json:"ev"`
				LiveTurns *int   `json:"liveTurns"`
			}
			if json.Unmarshal(out, &st) == nil && st.Ev == "status" && st.LiveTurns != nil {
				return *st.LiveTurns, nil
			}
		}
	}
	agt, err := lookupAccount(u.in.AgentUser)
	if err != nil {
		return 0, err
	}
	return countProcs(agt.uid, "mycel-launcher")
}

// launcherPrepareStop asks the launcher, as the server account (like launcherLiveTurns), to end the turns that run
// now for reason before its restart. An older launcher, or none running: nothing (the restart then cuts them as before).
func (u *updater) launcherPrepareStop(reason string) {
	srv, err := lookupAccount(u.in.ServerUser)
	if err != nil {
		return
	}
	self, _ := os.Executable()
	cmd := exec.Command(self, "launcher-status-as-server", "--sock", filepath.Join(u.e.base, "run-launcher", "launcher.sock"), "--prepare-stop", reason)
	cmd.Env = []string{"PATH=/usr/bin:/bin"}
	cmd.Dir = "/"
	cmd.SysProcAttr = &syscall.SysProcAttr{Credential: &syscall.Credential{Uid: uint32(srv.uid), Gid: uint32(srv.gid), Groups: []uint32{}}}
	out, err := cmd.Output()
	var ev struct {
		Ev    string `json:"ev"`
		Ended int    `json:"ended"`
	}
	if err == nil && json.Unmarshal(out, &ev) == nil && ev.Ev == "prepared" && ev.Ended > 0 {
		u.res.Notes = append(u.res.Notes, fmt.Sprintf("%d answer(s) still running were stopped for the update; they can be sent again", ev.Ended))
	}
}

// countProcs counts processes of uid whose name is not except.
func countProcs(uid int, except string) (int, error) {
	ents, err := os.ReadDir("/proc")
	if err != nil {
		return 0, err
	}
	n := 0
	for _, e := range ents {
		if _, err := strconv.Atoi(e.Name()); err != nil {
			continue
		}
		var st syscall.Stat_t
		if syscall.Stat("/proc/"+e.Name(), &st) != nil || int(st.Uid) != uid {
			continue
		}
		comm, _ := os.ReadFile("/proc/" + e.Name() + "/comm")
		if strings.TrimSpace(string(comm)) == except {
			continue
		}
		n++
	}
	return n, nil
}

// cmdLauncherStatusChild runs as the server account (see launcherLiveTurns): one status request, the answer line.
func cmdLauncherStatusChild(e *env, args []string) (int, error) {
	fs := flag.NewFlagSet("launcher-status-as-server", flag.ContinueOnError)
	sock := fs.String("sock", "", "launcher.sock")
	prepare := fs.String("prepare-stop", "", "instead of the status: tell the launcher it stops for this reason (update, update-root)")
	engineCheck := fs.Bool("engine-check", false, "instead of the status: the launcher's engine check (the bridge and every engine in the turn sandbox)")
	if err := fs.Parse(args); err != nil || *sock == "" || (*prepare != "" && *prepare != "update" && *prepare != "update-root") || (*engineCheck && *prepare != "") {
		return 2, usageError{"--sock [--prepare-stop update|update-root | --engine-check]"}
	}
	c, err := net.DialTimeout("unix", *sock, 3*time.Second)
	if err != nil {
		return 1, err
	}
	defer c.Close()
	req := `{"op":"status"}`
	wait := 5 * time.Second
	if *prepare != "" {
		// the launcher ends the running turns first (a kill takes up to 5 s) and answers then
		req, wait = `{"op":"prepare-stop","reason":"`+*prepare+`"}`, 15*time.Second
	}
	if *engineCheck {
		// the bridge and the engines run in parallel, 15 s each (mycel-launcher enginecheck.go)
		req, wait = `{"op":"sandbox-check"}`, 60*time.Second
	}
	_ = c.SetDeadline(time.Now().Add(wait))
	if _, err := c.Write([]byte(req + "\n")); err != nil {
		return 1, err
	}
	line, err := bufio.NewReader(c).ReadString('\n')
	if err != nil && line == "" {
		return 1, err
	}
	fmt.Fprint(e.stdout, line)
	return 0, nil
}

// ---------- app ----------

// updateApp copies the verified version folder to app/versions/<v> (server account's, like the macOS installer),
// asks the running version to switch (admin.js switch: state.json pending + app/current, as the server account),
// restarts the server and waits for the new version's /api/health; the bootstrap rolls back a version that does not
// come up, which is reported as rolled_back.
func (u *updater) updateApp(dir, v string) error {
	srv, err := lookupAccount(u.in.ServerUser)
	if err != nil {
		return err
	}
	versions := filepath.Join(u.e.base, "app", "versions")
	dest := filepath.Join(versions, v)
	if st, err := os.Lstat(dest); err == nil {
		// used again without a fresh copy when it verifies: touched first (its ctime moves to now, the link itself if it
		// is one), so the server's old-version prune (server/src/system/prune.ts leaves a folder changed in the last hour
		// when it is older than current, 24 hours when newer) does not remove it between this check and the switch
		if st.IsDir() {
			now := unix.NsecToTimespec(time.Now().UnixNano())
			_ = unix.UtimesNanoAt(unix.AT_FDCWD, dest, []unix.Timespec{now, now}, unix.AT_SYMLINK_NOFOLLOW)
		}
		if _, verr := bundle.VerifyDir(dest, v, bundle.Options{Keys: u.keys, AllowUnsigned: u.in.AllowUnsigned}); verr != nil {
			if err := os.RemoveAll(dest); err != nil {
				return err
			}
		} else if st.IsDir() {
			// an older update with umask 077 left 0700 folders: the launcher account cannot enter them
			if err := repairTree(dest, srv); err != nil {
				return fmt.Errorf("repair modes of %s: %v", dest, err)
			}
		}
	}
	if _, err := os.Lstat(dest); errors.Is(err, fs.ErrNotExist) {
		partial := dest + ".partial"
		if err := os.RemoveAll(partial); err != nil {
			return err
		}
		if err := copyTree(dir, partial, srv); err != nil {
			os.RemoveAll(partial)
			return err
		}
		if err := os.Rename(partial, dest); err != nil {
			return err
		}
	}
	// every run waits for the running answers before the server restarts (an administrator's and the dev server's
	// timer too, which runs this without --scheduled: an app-only update used to restart at once and cut a render off
	// mid-way); a scheduled run that found no quiet moment leaves the update for later
	if !u.waitForTurns() {
		// root files may be new already; the app (a server restart) waits like the rest
		return u.deferUpdate(v, "the app not switched yet")
	}
	u.res.AppUpdated = true
	systemd := u.in.Systemd && fileExists(systemdRunDir)
	sw := []string{"switch", v}
	if !systemd {
		sw = append(sw, "--restart") // the running server stops itself; the bootstrap (under supervise) starts v
	}
	// the newest history entry before this switch: a roll-back of v recorded by an earlier try is not this try's
	histBefore := u.lastHistory()
	// the AI engines switch at the same quiet moment, right before the app (engines.go); the record first
	u.enginesSwitch(v, false)
	if out, err := u.runAsSrv(sw, nil); err != nil {
		if rec := readEnginesRecord(u.e); rec.Switch != nil && !rec.Switch.Done && rec.Switch.App == v {
			u.putBack(rec.Switch)
			u.enginesSettle("aborted", "the app's switch failed", false)
		}
		return fmt.Errorf("switch: %v %s", err, strings.TrimSpace(out))
	}
	if systemd {
		_ = u.retireBoxRunner(systemd)
		if err := u.restartSrv(); err != nil {
			return err
		}
	}
	migrateWait := bootflags.MigrateTimeout(bootstrapCommand(u.e, u.in, systemd))
	switched := time.Now()
	deadline := switched.Add(u.healthTimeout)
	// a roll-back is reported once it has lasted rollbackGrace: when the old version cannot read the database the new
	// one migrated, the bootstrap goes forward to v again (state.json forward), which then gets its own health wait
	var rbAt time.Time
	forwardSeen, sawMigrating, checkSeen := false, false, false
	for time.Now().Before(deadline) {
		h := health(u.in.Port, 3*time.Second)
		if h["ok"] == true && h["version"] == v {
			// the bootstrap keeps a version that answers health only once its engine check passed (QA TC-3523,
			// native/cmd/mycel-bootstrap/enginecheck.go): while state.json still has v pending it may roll back yet
			// The answer and the state are two reads: the bootstrap may roll v back between them (v answered health,
			// then state.json says rolled back, no longer pending). "Not pending" alone is then not "kept": a roll-back
			// the bootstrap recorded for v since the switch goes to the roll-back wait below, unless it went forward to
			// v again. It was reported "ok" (exit 0) for a version that no longer ran.
			pending := u.stillPending(v)
			rolledBackNow := u.rolledBack(v) != "" && u.lastHistory() != histBefore && !u.forwardTo(v)
			if !pending && !rolledBackNow {
				u.res.Result = "ok"
				return nil
			}
			if pending && !checkSeen {
				checkSeen = true
				if d := time.Now().Add(engineCheckWait); d.After(deadline) {
					deadline = d
				}
			}
		}
		if h["status"] == "migrating" && h["version"] == v {
			// v is updating a large database before it listens: wait while it says so, then the usual health wait; no
			// more time once it has said so for migrateWait after the switch (the bootstrap's --migrate-timeout; QA TC-278)
			sawMigrating = true
			if now := time.Now(); now.Before(switched.Add(migrateWait)) {
				if d := now.Add(u.healthTimeout); d.After(deadline) {
					deadline = d
				}
			} else if deadline.After(now) {
				deadline = now
			}
		}
		if u.forwardTo(v) {
			rbAt = time.Time{}
			if !forwardSeen {
				forwardSeen = true
				deadline = time.Now().Add(u.healthTimeout)
			}
		} else if rb := u.rolledBack(v); rb != "" {
			if rbAt.IsZero() {
				rbAt = time.Now()
				if d := rbAt.Add(rollbackGrace + time.Second); d.After(deadline) {
					deadline = d
				}
			}
			if time.Since(rbAt) >= rollbackGrace {
				u.res.Result, u.res.Detail = "rolled_back", rb
				return nil
			}
		} else {
			rbAt = time.Time{}
		}
		time.Sleep(min(2*time.Second, max(rollbackGrace/4, 50*time.Millisecond)))
	}
	if rb := u.rolledBack(v); rb != "" && !u.forwardTo(v) {
		u.res.Result, u.res.Detail = "rolled_back", rb
		return nil
	}
	if checkSeen && u.stillPending(v) {
		// healthy, but the bootstrap has not kept it yet: its engine check (QA TC-3523) did not finish
		return fmt.Errorf("version %s answers /api/health, but the bootstrap's AI engine check did not finish within %v of the switch; the bootstrap keeps or rolls back the version when it does (sudo mycel-ctl status)", v, time.Since(switched).Round(time.Second))
	}
	if sawMigrating {
		return fmt.Errorf("version %s did not finish updating its database and answer /api/health within %v of the switch", v, time.Since(switched).Round(time.Second))
	}
	return fmt.Errorf("version %s did not answer /api/health within %v", v, u.healthTimeout)
}

// bootstrapCommand: the command line of the bootstrap that watches the update, for the flags `update` must agree with
// (native/internal/bootflags: --migrate-timeout, how long after the switch a version that reports it is updating its
// database is waited for). Under systemd the server unit's ExecStart as systemd has loaded it (drop-ins, quoting and
// line continuations applied: `systemctl show -p ExecStart`); else, or when that says nothing, the installed unit file
// and its drop-ins (<unit>.d/*.conf in name order, an empty ExecStart= resets); without a unit, the one the installer
// and supervise use (bootstrapArgv).
func bootstrapCommand(e *env, in *Install, systemd bool) []string {
	unitName := in.ID + "-server.service"
	if systemd {
		if out, err := exec.Command(e.systemctl, "show", "-p", "ExecStart", "--value", unitName).Output(); err == nil {
			if argv := execStartArgv(string(out)); len(argv) > 0 {
				return argv
			}
		}
	}
	unit := filepath.Join(systemdUnitDir, unitName)
	files := []string{unit}
	if d, err := filepath.Glob(filepath.Join(unit+".d", "*.conf")); err == nil {
		files = append(files, d...) // Glob sorts
	}
	var argv []string
	found := false
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(b), "\n") {
			k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
			if !ok || strings.TrimSpace(k) != "ExecStart" {
				continue
			}
			v = strings.TrimSpace(v)
			found = true
			argv = strings.Fields(strings.TrimLeft(v, "-@:+!"))
		}
	}
	if !found || len(argv) == 0 {
		return bootstrapArgv(in)
	}
	return argv
}

// execStartArgv: the arguments of the last command in `systemctl show -p ExecStart --value`
// ("{ path=/x ; argv[]=/x --a b ; ignore_errors=no ; ... }"), nil when there is none
func execStartArgv(show string) []string {
	i := strings.LastIndex(show, "argv[]=")
	if i < 0 {
		return nil
	}
	rest := show[i+len("argv[]="):]
	if j := strings.Index(rest, " ;"); j >= 0 {
		rest = rest[:j]
	}
	return strings.Fields(rest)
}

// rollbackGrace: how long a roll-back must last before `update` reports it (the old version's start and exit 75, then
// the bootstrap's step forward to v again; native/cmd/mycel-bootstrap)
var rollbackGrace = 20 * time.Second

// forwardTo: the bootstrap went forward to v again after the version it rolled back to could not read the database
func (u *updater) forwardTo(v string) bool {
	b, err := os.ReadFile(filepath.Join(u.e.base, "app", "state.json"))
	if err != nil {
		return false
	}
	var st struct {
		Forward *string `json:"forward"`
	}
	return json.Unmarshal(b, &st) == nil && st.Forward != nil && *st.Forward == v
}

// engineCheckWait: how long `update` waits for the bootstrap's engine check once v answers health (the bootstrap's own
// bound is about 65 s: the launcher may be restarting, then the launch itself)
var engineCheckWait = 90 * time.Second

// stillPending reads app/state.json: v is still the pending update (the bootstrap has not kept or rolled it back yet)
func (u *updater) stillPending(v string) bool {
	b, err := os.ReadFile(filepath.Join(u.e.base, "app", "state.json"))
	if err != nil {
		return false
	}
	var st struct {
		Pending *string `json:"pending"`
	}
	return json.Unmarshal(b, &st) == nil && st.Pending != nil && *st.Pending == v
}

// lastHistory reads app/state.json: its newest history entry as written, with the number of entries ("" = no file,
// no entry). It tells a roll-back the bootstrap recorded since a switch from one an earlier try left there.
func (u *updater) lastHistory() string {
	b, err := os.ReadFile(filepath.Join(u.e.base, "app", "state.json"))
	if err != nil {
		return ""
	}
	var st struct {
		History []json.RawMessage `json:"history"`
	}
	if json.Unmarshal(b, &st) != nil || len(st.History) == 0 {
		return ""
	}
	// read and written again, so the same entry compares equal whoever wrote the file (the server's switch writes the
	// whole file again with its own JSON spelling: "<" where Go writes "\u003c")
	var last any
	if json.Unmarshal(st.History[len(st.History)-1], &last) != nil {
		return ""
	}
	b, _ = json.Marshal(last)
	return fmt.Sprintf("%d %s", len(st.History), b)
}

// rolledBack reads app/state.json: the bootstrap recorded a roll-back away from v (returns its detail).
func (u *updater) rolledBack(v string) string {
	b, err := os.ReadFile(filepath.Join(u.e.base, "app", "state.json"))
	if err != nil {
		return ""
	}
	var st struct {
		Pending *string `json:"pending"`
		History []struct {
			From   *string `json:"from"`
			To     string  `json:"to"`
			Result string  `json:"result"`
			Detail *string `json:"detail"`
		} `json:"history"`
	}
	if json.Unmarshal(b, &st) != nil || len(st.History) == 0 {
		return ""
	}
	h := st.History[len(st.History)-1]
	if h.Result == "rolled_back" && (h.From != nil && *h.From == v || h.To == v) && (st.Pending == nil || *st.Pending != v) {
		if h.Detail != nil {
			return *h.Detail
		}
		return "rolled back"
	}
	return ""
}

// mkdirAll755 creates dir and every missing parent with mode 755 whatever the process umask (os.MkdirAll alone
// applies the umask, so a `mycel-ctl update` run with umask 077 would leave folders the other accounts cannot enter).
// Folders that exist already keep their mode.
func mkdirAll755(dir string) error {
	var missing []string
	for d := dir; ; d = filepath.Dir(d) {
		if _, err := os.Lstat(d); err == nil {
			break
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		missing = append(missing, d)
		if filepath.Dir(d) == d {
			break
		}
	}
	for i := len(missing) - 1; i >= 0; i-- {
		if err := os.Mkdir(missing[i], 0o755); err != nil && !errors.Is(err, fs.ErrExist) {
			return err
		}
		if err := os.Chmod(missing[i], 0o755); err != nil {
			return err
		}
	}
	return nil
}

// repairTree sets the modes and the owner copyTree gives on a version folder that exists already: folders 755, files
// 755 when the owner can execute them and 644 otherwise. Servers that updated with umask 077 have 0700 folders that
// the launcher (another account) cannot enter; this heals them. Links are left alone.
func repairTree(root string, owner account) error {
	return filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		var mode os.FileMode
		switch {
		case d.IsDir():
			mode = 0o755
		case d.Type().IsRegular():
			info, err := d.Info()
			if err != nil {
				return err
			}
			mode = 0o644
			if info.Mode()&0o111 != 0 {
				mode = 0o755
			}
		default:
			return nil
		}
		if err := os.Lchown(p, owner.uid, owner.gid); err != nil {
			return err
		}
		return os.Chmod(p, mode)
	})
}

// copyTree copies a verified bundle folder to dest, owned by the server account (folders 755, files 755/644).
func copyTree(src, dest string, owner account) error {
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		t := filepath.Join(dest, rel)
		switch {
		case d.IsDir():
			if err := os.Mkdir(t, 0o755); err != nil && !(rel == "." && errors.Is(err, fs.ErrExist)) {
				return err
			}
			// Mkdir applies the umask (077 under mycel-link): set the mode again so it does not depend on the process
			if err := os.Chmod(t, 0o755); err != nil {
				return err
			}
		case d.Type().IsRegular():
			if err := copyFile(p, t); err != nil {
				return err
			}
		default:
			return fmt.Errorf("%s is not a file or folder", rel)
		}
		return os.Lchown(t, owner.uid, owner.gid)
	})
}

// runAsServer runs the CURRENT version's admin.js as the server account (its SERVER_VERSION is the running one, so
// `switch <new>` is not "already running"), with an empty environment besides the installation's.
func (u *updater) runAsServer(args []string, extraEnv []string) (string, error) {
	return u.runAdmin(filepath.Join(u.in.Base, "app", "current"), args, extraEnv)
}

// runVersionAsServer runs the admin.js of app/versions/<v> instead (readSchedule: `update-window` of the root files'
// version when the app that runs is older and does not know the command). The folder is the server account's like
// app/current, and the program runs as that account: it can say nothing it could not say through app/current.
func (u *updater) runVersionAsServer(v string, args []string, extraEnv []string) (string, error) {
	if !bundle.ValidVersion(v) {
		return "", fmt.Errorf("bad version %q", v)
	}
	return u.runAdmin(filepath.Join(u.in.Base, "app", "versions", v), args, extraEnv)
}

func (u *updater) runAdmin(dir string, args []string, extraEnv []string) (string, error) {
	srv, err := lookupAccount(u.in.ServerUser)
	if err != nil {
		return "", err
	}
	// a hung admin.js must not hold the update timer's job (TimeoutStartSec): update-window is a settings read
	limit := 10 * time.Minute
	if args[0] == "update-window" {
		limit = 2 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	cmd := exec.CommandContext(ctx, filepath.Join(dir, "bin", "bun"), append([]string{filepath.Join(dir, "server", "src", "admin.js")}, args...)...)
	cmd.Dir = "/"
	cmd.Env = append(adminEnv(u.in), extraEnv...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Credential: &syscall.Credential{Uid: uint32(srv.uid), Gid: uint32(srv.gid), Groups: []uint32{}}}
	// the server account's program: at most 1 MiB of output kept, and a child left holding the pipe does not keep
	// this waiting past the program's own end
	var out limitedBuffer
	out.b = &bytes.Buffer{}
	out.max = 1 << 20
	cmd.Stdout, cmd.Stderr = &out, &out
	cmd.WaitDelay = 5 * time.Second
	err = cmd.Run()
	if errors.Is(err, exec.ErrWaitDelay) && cmd.ProcessState != nil && cmd.ProcessState.Success() {
		err = nil // it ended well; only a child it left kept the pipe open
	}
	return out.b.String(), err
}

// adminEnv is admin.js's environment: the installation's, and MYCEL_ALLOW_UNSIGNED=1 when the install accepts unsigned
// versions, as the server unit has it (serverEnv): without it `admin.js switch` of a signed running version refused an
// unsigned one that mycel-ctl had just accepted ("bundle is not signed"; seen in the 0.2.14 -> 0.2.19 container run).
func adminEnv(in *Install) []string {
	b := in.Base
	env := []string{"PATH=/usr/bin:/bin", "HOME=" + filepath.Join(b, "data"), "LANG=C.UTF-8", "MYCEL_MODE=prod",
		"MYCEL_CONFIG=" + filepath.Join(b, "config", "server.json"), "MYCEL_INSTALL_BASE=" + b, "MYCEL_LABEL=" + in.ID}
	if in.AllowUnsigned {
		env = append(env, "MYCEL_ALLOW_UNSIGNED=1")
	}
	return env
}

func (u *updater) restartServer() error {
	if out, err := exec.Command(u.e.systemctl, "restart", u.in.ID+"-server.service").CombinedOutput(); err != nil {
		return fmt.Errorf("restart server: %v %s", err, out)
	}
	return nil
}

// compareVersions orders versions exactly like server/src/system/update.ts compareVersions (the app's own updater,
// the installer's `admin.js compare-versions` and the release scripts): -1, 0, 1. Semver: numbers compare as numbers,
// a release is newer than its pre-releases, pre-release identifiers compare one by one (all-digit ones as numbers, so
// rc.10 is newer than rc.9; numeric before text; text by bytes; more identifiers newer when the rest is equal), build
// metadata (+...) is ignored. To give the same answer on every input, numbers are read the way JavaScript reads them:
// a part of the main version is its leading digits (parseInt, none = 0), an identifier is numeric only when it is all
// digits (/^\d+$/), and both become float64 like a JavaScript number. testdata/version-order.json is checked by both
// sides (TestCompareVersionsMatchesServer here, tests/unit/g-update.test.ts there).
func compareVersions(a, b string) int { return version.Compare(a, b) }
