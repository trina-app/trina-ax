// The AI engines move with the version (docs/decisions/20261203-engines-follow-kit.md). `mycel-ctl update` (root)
// installs the kit's pinned engines and points app/engines/<n>/current at them right before the app's switch; it
// writes the switch to root/engines.json first (root's file: the server account cannot invent a switch for the
// bootstrap to follow). Before each start the bootstrap points the links where the version it starts belongs:
//
//   - the switch's own version (switch.app): the new engines (`to`), unless the switch was aborted or rolled back
//   - an older version (a roll-back, a manual Admin › System › Go back): the engines it ran with (`from`), while their
//     folder is kept (the server's prune keeps switch.from while state.json has a previous); when it is gone the newer
//     engine stays (Admin › System warns)
//   - a newer version: the links stay
//
// The bootstrap runs as the server account, which owns app/engines: it gains no right it does not have. A link is
// renamed over only when the target is a regular file (not a link) whose sha256 starts with the folder's name.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"

	"mycel/native/internal/version"
)

// rootOwner: the owner root/engines.json must have (tests: their own uid)
var rootOwner = 0

var (
	sha12Re   = regexp.MustCompile(`^[0-9a-f]{12}$`)
	engineRe2 = regexp.MustCompile(`^(claude|codex)$`)
)

type switchStep struct {
	From        string `json:"from"`
	FromVersion string `json:"fromVersion"`
	To          string `json:"to"`
	ToVersion   string `json:"toVersion"`
}

type engineSwitch struct {
	App     string                `json:"app"`
	Engines map[string]switchStep `json:"engines"`
	Done    bool                  `json:"done"`
	Result  string                `json:"result"`
}

// readSwitch reads root/engines.json's switch: a regular file of root's, not writable by others; nil otherwise.
func readSwitch() *engineSwitch {
	p := filepath.Join(filepath.Dir(*appDir), "root", "engines.json")
	f, err := os.OpenFile(p, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil
	}
	defer f.Close()
	var st syscall.Stat_t
	if syscall.Fstat(int(f.Fd()), &st) != nil || st.Mode&syscall.S_IFMT != syscall.S_IFREG || int(st.Uid) != rootOwner || st.Mode&0o022 != 0 || st.Size > 64<<10 {
		return nil
	}
	var rec struct {
		Switch *engineSwitch `json:"switch"`
	}
	b, err := io.ReadAll(io.LimitReader(f, 64<<10))
	if err != nil || json.Unmarshal(b, &rec) != nil || rec.Switch == nil || !validVersion(rec.Switch.App) {
		return nil
	}
	return rec.Switch
}

// switchedFor: the engines root switched for version v (an engine check failure of one of them rolls v back; of any
// other it is a warning)
func switchedFor(v string) map[string]bool {
	out := map[string]bool{}
	sw := readSwitch()
	if sw == nil || sw.App != v || (sw.Done && sw.Result != "ok") {
		return out
	}
	for n, s := range sw.Engines {
		if engineRe2.MatchString(n) && sha12Re.MatchString(s.From) && sha12Re.MatchString(s.To) && s.From != s.To {
			out[n] = true
		}
	}
	return out
}

// alignEngines points each engine of root's last switch where version v belongs (see above). It returns what it did
// for the history and the log ("" when nothing changed).
func alignEngines(v string) string {
	sw := readSwitch()
	if sw == nil {
		return ""
	}
	c := version.Compare(v, sw.App)
	back := c < 0 || (c == 0 && sw.Done && (sw.Result == "aborted" || sw.Result == "rolled_back"))
	if c > 0 {
		return ""
	}
	names := make([]string, 0, len(sw.Engines))
	for n := range sw.Engines {
		names = append(names, n)
	}
	sort.Strings(names)
	var moved, kept []string
	for _, n := range names {
		s := sw.Engines[n]
		if !engineRe2.MatchString(n) || !sha12Re.MatchString(s.From) || !sha12Re.MatchString(s.To) {
			continue
		}
		target, tv := s.To, s.ToVersion
		if back {
			target, tv = s.From, s.FromVersion
		}
		switch err := pointEngine(filepath.Join(*appDir, "engines", n), n, target); {
		case err == nil:
			moved = append(moved, n+" "+orDash(tv))
		case errors.Is(err, errSame):
		default:
			kept = append(kept, fmt.Sprintf("%s stays (%s %s: %v)", n, orDash(tv), target, err))
		}
	}
	var parts []string
	if len(moved) > 0 {
		w := "engines to"
		if back {
			w = "engines back to"
		}
		parts = append(parts, w+": "+strings.Join(moved, ", "))
	}
	if len(kept) > 0 {
		parts = append(parts, strings.Join(kept, ", "))
	}
	if len(parts) == 0 {
		return ""
	}
	return " (" + strings.Join(parts, "; ") + ")"
}

var errSame = errors.New("already there")

const heldDir = unix.O_RDONLY | unix.O_DIRECTORY | unix.O_NOFOLLOW | unix.O_CLOEXEC | unix.O_NONBLOCK

// pointEngine renames a new link over <dir>/current naming target, after checking <dir>/<target>/<n> is a regular file
// whose sha256 starts with target. Every step is relative to the held folder, no link followed.
func pointEngine(dir, n, target string) error {
	fd, err := unix.Open(dir, heldDir, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	buf := make([]byte, 64)
	if k, err := unix.Readlinkat(fd, "current", buf); err == nil && string(buf[:k]) == target {
		return errSame
	}
	sub, err := unix.Openat(fd, target, heldDir, 0)
	if err != nil {
		return fmt.Errorf("its folder is gone")
	}
	pfd, err := unix.Openat(sub, n, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	unix.Close(sub)
	if err != nil {
		return fmt.Errorf("its program is gone")
	}
	f := os.NewFile(uintptr(pfd), n)
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		f.Close()
		return fmt.Errorf("not a regular file")
	}
	h := sha256.New()
	_, err = io.Copy(h, f)
	f.Close()
	if err != nil || !strings.HasPrefix(hex.EncodeToString(h.Sum(nil)), target) {
		return fmt.Errorf("its program is not the one installed")
	}
	tmp := ".current-bootstrap"
	_ = unix.Unlinkat(fd, tmp, 0)
	if err := unix.Symlinkat(target, fd, tmp); err != nil {
		return err
	}
	if err := unix.Renameat(fd, tmp, fd, "current"); err != nil {
		_ = unix.Unlinkat(fd, tmp, 0)
		return err
	}
	_ = unix.Fsync(fd)
	return nil
}
