package main

// The AI engines follow the lock of the app (docs/decisions/20261213-engine-swap-on-update.md). Every bundle carries
// engines.lock.json (the pinned Claude Code and Codex releases: address, SHA-256, size, version; for Codex also the
// program's own SHA-256 and size inside the archive, which name and check what is installed; the Codex model catalog),
// covered by its signed manifest. Before this, only install-linux.sh replaced an engine, so a pin that moved
// never reached a server that updates by itself.
//
// What `mycel-ctl update` does with it, for each engine root/install.json names:
//   - the lock's program is app/engines/<name>/current/<name> already: nothing;
//   - else it is staged while the server runs: a <sha12> folder there whose program has the lock's SHA-256 is used again
//     (the previous engine, kept for a roll-back), or root/engines.sh (the installer's own download and checks: the
//     host's engine cache for hosted tenants, else the lock's https address; SHA-256 and size; ELF of this arch) fetches
//     it into root's work folder, Go checks the SHA-256 and size once more, and it is moved into app/engines/<name>
//     under a temporary name (server account, engine group, 750, as the installer puts it). Codex gets the version's
//     model_catalog.json next to it. Then its --version, as the engine account in bwrap with no network, must be the
//     lock's: a hosted tenant refuses another version, a self-install keeps its engine (both say so); only then is the
//     folder named <sha12> (settleEngine: the folder current names is never moved away);
//   - `current` is flipped (a new link renamed over it, never missing) right before the app's switch, or, when this run
//     switches no app, at a quiet moment (no turn, no server maintenance).
// app/engines belongs to the server account: root opens every step of the path without following a link and writes
// only by renames of files it made in its own folder (.install-tmp).
//
// At the end of every run (enginesAfter), the engines follow the lock of the version app/current names, read once and
// checked against that version's signed manifest: after a roll-back that is the old version's lock, whose engine
// folder was kept (the server's prune keeps the engines of kept versions), so the old engine is back without a
// download; a server whose app updated itself (it cannot swap an engine) catches up; a failed download is tried
// again (the timer after engineRetry, an administrator's run at once). A failure never fails the update: the app runs
// with the engine it had, root/engines.json records why, and `mycel-ctl status` shows it.

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
	"mycel/native/internal/bundle"
)

const (
	engineLockFile   = "engines.lock.json"
	engineScriptName = "engines.sh"
	engineStateFile  = "engines.json"
	codexCatalogName = "model_catalog.json"
)

var (
	// engineCacheDir: the host's read-only engine cache of hosted tenants (install-linux.sh ENGINE_CACHE); a variable for the tests
	engineCacheDir = "/var/cache/mycel-engines"
	// engineFetchTimeout bounds one engine's fetch (a 400 MB download on a slow line); engineRetry spaces the timer's
	// tries of a fetch that failed
	engineFetchTimeout       = 30 * time.Minute
	engineFetchTimeoutHosted = 8 * time.Minute
	engineRetry              = time.Hour

	engineURLRe    = regexp.MustCompile(`^https://[A-Za-z0-9./_+%-]+$`) // install-linux.sh / engines.sh download
	engineSHARe    = regexp.MustCompile(`^[0-9a-f]{64}$`)
	engineSHA12Re  = regexp.MustCompile(`^[0-9a-f]{12}$`)
	engineStagedRe = regexp.MustCompile(`^\.stage-[0-9a-f]{12}$`) // stagedName (prune.ts leaves it: "not an engine folder")

	// engineTidyMax bounds the names tidyStaged reads in one engine folder (an engine folder holds a handful)
	engineTidyMax = 4096
	// engineAfterClaim: a test hook, between root's claim of a staged folder and its hash
	engineAfterClaim func(name string)
	engineVerRe      = regexp.MustCompile(`^[0-9]+\.[0-9]+\.[0-9]+$`)
	engineMemberRe   = regexp.MustCompile(`^[A-Za-z0-9._][A-Za-z0-9._-]*$`) // never an option to tar
	engineCatalogRe  = regexp.MustCompile(`^[A-Za-z0-9._/-]+$`)
)

// engineLock is one engine's pin for this machine (engines.lock.json, linux-<arch>). Sha256 and Size are the
// program's, the file an install keeps (its folder is <Sha256[:12]>): for Claude Code the download itself, for Codex
// the lock's memberSha256/memberSize (the program inside the release archive). FetchSha256/FetchSize are the download's
// (Codex: the archive's sha256/size), which engines.sh checks before it unpacks.
type engineLock struct {
	Name, Version, URL, Sha256, Member string
	Size                               int64
	FetchSha256                        string
	FetchSize                          int64
	// Catalog: Codex's locked model catalog from the same version folder (nil: none named or none there)
	Catalog []byte
}

func (l engineLock) sha12() string { return l.Sha256[:12] }

// parseEngineLock reads the entries for linux-<arch>; read gives a file of the same (verified) version folder.
func parseEngineLock(b []byte, arch string, read func(rel string) ([]byte, error)) (map[string]engineLock, error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return nil, fmt.Errorf("%s is not readable: %v", engineLockFile, err)
	}
	out := map[string]engineLock{}
	for _, name := range []string{"claude", "codex"} {
		r, ok := raw[name]
		if !ok {
			continue
		}
		var e map[string]json.RawMessage
		if json.Unmarshal(r, &e) != nil {
			return nil, fmt.Errorf("%s: %s is not an object", engineLockFile, name)
		}
		var ver, cat string
		_ = json.Unmarshal(e["version"], &ver)
		_ = json.Unmarshal(e["modelCatalog"], &cat)
		pa, ok := e["linux-"+arch]
		if !ok {
			continue // no build of this engine for this processor: nothing to follow
		}
		var p struct {
			URL          string `json:"url"`
			Sha256       string `json:"sha256"`
			Size         int64  `json:"size"`
			Member       string `json:"member"`
			MemberSha256 string `json:"memberSha256"`
			MemberSize   int64  `json:"memberSize"`
		}
		if json.Unmarshal(pa, &p) != nil {
			return nil, fmt.Errorf("%s: %s linux-%s is not readable", engineLockFile, name, arch)
		}
		if name == "codex" && p.MemberSha256 == "" && p.MemberSize == 0 {
			// a lock made before the program's own hash was pinned (an older version's, after a roll-back): its sha256
			// is the archive's, which no installed program has, so there is nothing to compare or fetch; Codex stays as it is
			continue
		}
		switch {
		case !engineVerRe.MatchString(ver):
			return nil, fmt.Errorf("%s: %s has a bad version %q", engineLockFile, name, ver)
		case !engineURLRe.MatchString(p.URL):
			return nil, fmt.Errorf("%s: bad address %s", engineLockFile, p.URL)
		case !engineSHARe.MatchString(p.Sha256):
			return nil, fmt.Errorf("%s: %s has a bad SHA-256", engineLockFile, name)
		case p.Size <= 0:
			return nil, fmt.Errorf("%s: %s has a bad size", engineLockFile, name)
		case name == "codex" && !engineMemberRe.MatchString(p.Member):
			return nil, fmt.Errorf("%s: bad codex member name", engineLockFile)
		case name == "codex" && (!engineSHARe.MatchString(p.MemberSha256) || p.MemberSize <= 0):
			// the archive's hash is not the program's: without the program's own, nothing can be checked or named
			return nil, fmt.Errorf("%s: codex has no memberSha256 / memberSize (the program's own SHA-256 and size)", engineLockFile)
		}
		l := engineLock{Name: name, Version: ver, URL: p.URL, Sha256: p.Sha256, Size: p.Size, Member: p.Member, FetchSha256: p.Sha256, FetchSize: p.Size}
		if name == "codex" {
			l.Sha256, l.Size = p.MemberSha256, p.MemberSize
		}
		if name == "codex" && cat != "" && read != nil {
			// the installer's rule for the catalog's name in the lock (install-linux.sh install_engines)
			if !engineCatalogRe.MatchString(cat) || strings.Contains(cat, "..") || strings.HasPrefix(cat, "/") {
				return nil, fmt.Errorf("%s: bad modelCatalog %q", engineLockFile, cat)
			}
			if c, err := read(cat); err == nil {
				l.Catalog = c
			}
		}
		out[name] = l
	}
	return out, nil
}

// bundleEngineLock: the lock of a bundle folder VerifyDir accepted (root's own work folder). ok false: no lock.
func bundleEngineLock(dir, arch string) (map[string]engineLock, bool, error) {
	b, err := os.ReadFile(filepath.Join(dir, engineLockFile))
	if errors.Is(err, os.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	l, err := parseEngineLock(b, arch, func(rel string) ([]byte, error) { return os.ReadFile(filepath.Join(dir, filepath.FromSlash(rel))) })
	return l, err == nil, err
}

// readPlain reads a regular file without following a link at its last step and without blocking (a FIFO), at most max
// bytes. For files of the server account's folders whose content is checked afterwards.
func readPlain(p string, max int64) ([]byte, error) {
	f, err := os.OpenFile(p, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if !st.Mode().IsRegular() || st.Size() > max {
		return nil, fmt.Errorf("%s is not a small regular file", p)
	}
	return io.ReadAll(io.LimitReader(f, max))
}

// runningEngineLock: the lock of the version app/current names. The version folder is the server account's, so each
// file is read once and its bytes checked against the version's signed manifest (as install-linux.sh repair verifies a
// root-only copy). ok false: no app/current, or a version without a lock (nothing to follow).
func (u *updater) runningEngineLock() (string, map[string]engineLock, bool, error) {
	v := currentVersion(u.e.base)
	if v == "" || !bundle.ValidVersion(v) {
		return "", nil, false, nil
	}
	dir := filepath.Join(u.e.base, "app", "versions", v)
	lockRaw, err := readPlain(filepath.Join(dir, engineLockFile), 1<<20)
	if errors.Is(err, os.ErrNotExist) {
		return v, nil, false, nil
	}
	if err != nil {
		return v, nil, false, err
	}
	manRaw, err := readPlain(filepath.Join(dir, "manifest.json"), 16<<20)
	if err != nil {
		return v, nil, false, fmt.Errorf("version %s: %v", v, err)
	}
	var m bundle.Manifest
	if json.Unmarshal(manRaw, &m) != nil || m.Format != 1 || m.Version != v {
		return v, nil, false, fmt.Errorf("version %s: its manifest is not one of this version", v)
	}
	// the signature too is read without following a link or blocking, into root's own folder, and checked there
	vdir := filepath.Join(u.work, "verify-"+v)
	if err := os.MkdirAll(vdir, 0o700); err != nil {
		return v, nil, false, err
	}
	defer os.RemoveAll(vdir)
	if sig, err := readPlain(filepath.Join(dir, "manifest.sig"), 64<<10); err == nil {
		if err := os.WriteFile(filepath.Join(vdir, "manifest.sig"), sig, 0o600); err != nil {
			return v, nil, false, err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return v, nil, false, fmt.Errorf("version %s: %v", v, err)
	}
	if err := bundle.VerifyManifestSig(vdir, manRaw, bundle.Options{Keys: u.keys, AllowUnsigned: u.in.AllowUnsigned}); err != nil {
		return v, nil, false, fmt.Errorf("version %s: %v", v, err)
	}
	signed := func(rel string, b []byte) error {
		want, ok := m.Files[rel]
		sum := sha256.Sum256(b)
		if !ok || want.Size != int64(len(b)) || want.Sha256 != hex.EncodeToString(sum[:]) {
			return fmt.Errorf("version %s: %s changed since the release", v, rel)
		}
		return nil
	}
	if err := signed(engineLockFile, lockRaw); err != nil {
		return v, nil, false, err
	}
	locks, err := parseEngineLock(lockRaw, u.arch, func(rel string) ([]byte, error) {
		b, err := readPlain(filepath.Join(dir, filepath.FromSlash(rel)), 16<<20)
		if err != nil {
			return nil, err
		}
		return b, signed(rel, b)
	})
	return v, locks, err == nil, err
}

// ---- app/engines, without following a link ----

const engDirFlags = unix.O_RDONLY | unix.O_DIRECTORY | unix.O_NOFOLLOW | unix.O_CLOEXEC

// openEngineDir opens <base>/app/engines/<name>; create makes app/engines and <name> when they are missing (owner own,
// 750, as install-linux.sh mk). Every step is opened without following a link.
func openEngineDir(base, name string, create bool, own account) (int, error) {
	fd, err := unix.Open(base, engDirFlags, 0)
	if err != nil {
		return -1, err
	}
	for i, c := range []string{"app", "engines", name} {
		nfd, err := unix.Openat(fd, c, engDirFlags, 0)
		if errors.Is(err, unix.ENOENT) && create && i > 0 {
			if err = unix.Mkdirat(fd, c, 0o750); err == nil || errors.Is(err, unix.EEXIST) {
				if nfd, err = unix.Openat(fd, c, engDirFlags, 0); err == nil {
					if err = unix.Fchown(nfd, own.uid, own.gid); err == nil {
						err = unix.Fchmod(nfd, 0o750)
					}
					if err != nil {
						unix.Close(nfd)
					}
				}
			}
		}
		unix.Close(fd)
		if err != nil {
			return -1, fmt.Errorf("app/engines/%s: %s: %v (a link or not a folder?)", name, c, err)
		}
		fd = nfd
	}
	return fd, nil
}

// engineTarget: the <sha12> folder current names ("" when it names none)
func engineTarget(nfd int) string {
	buf := make([]byte, 64)
	n, err := unix.Readlinkat(nfd, "current", buf)
	if err != nil || n <= 0 || n >= len(buf) {
		return ""
	}
	t := string(buf[:n])
	if !engineSHA12Re.MatchString(t) {
		return ""
	}
	return t
}

// engineFileSum: the SHA-256 of <sub>/<name> in the engine folder, read without following a link ("" when it is not a
// regular file of exactly size bytes there; the size is checked before any byte is read)
func engineFileSum(nfd int, sub, name string, size int64) string {
	if !engineSHA12Re.MatchString(sub) && !engineStagedRe.MatchString(sub) {
		return ""
	}
	sfd, err := unix.Openat(nfd, sub, engDirFlags, 0)
	if err != nil {
		return ""
	}
	defer unix.Close(sfd)
	ffd, err := unix.Openat(sfd, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0)
	if err != nil {
		return ""
	}
	f := os.NewFile(uintptr(ffd), name)
	defer f.Close()
	// the size first, from the open file: app/engines is the server account's, and a huge (sparse) file there must
	// cost nothing, not hours of hashing under root's update lock
	if st, err := f.Stat(); err != nil || !st.Mode().IsRegular() || st.Size() != size {
		return ""
	}
	return sumExact(f, size)
}

// sumExact: the SHA-256 of r when it has exactly size bytes, read no further than size+1 (a file that grows after its
// size was checked is not read to its end); "" otherwise
func sumExact(r io.Reader, size int64) string {
	if size <= 0 {
		return ""
	}
	h := sha256.New()
	n, err := io.CopyN(h, r, size+1)
	if n != size || !errors.Is(err, io.EOF) {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

// asideName: a name prune.ts removes a day later (its TRASH pattern)
func asideName() string {
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	return ".prune-" + hex.EncodeToString(b)
}

// settleEngine gives the checked folder tmp (placeEngine's) its name sha12; exchange true: not now. The folder current
// names (cur) is never moved away: when it is sha12 and there (its program is not the pin: damaged), the two are
// exchanged later in one step (swapEngine, where the other flips happen: with the app's switch or at a quiet moment),
// so current names a folder at every moment. When current names sha12 and no such folder exists (current dangles),
// nothing runs from it: a plain rename now. Another folder already called sha12 (an earlier try that was not the pin)
// is renamed aside first.
func settleEngine(nfd int, tmp, sha12, cur string) (exchange bool, err error) {
	var st unix.Stat_t
	there := unix.Fstatat(nfd, sha12, &st, unix.AT_SYMLINK_NOFOLLOW) == nil
	if sha12 == cur && there {
		return true, nil
	}
	if there {
		if err := unix.Renameat(nfd, sha12, nfd, asideName()); err != nil {
			return false, err
		}
	}
	if err := unix.Renameat(nfd, tmp, nfd, sha12); err != nil {
		return false, err
	}
	return false, unix.Fsync(nfd)
}

// swapEngine exchanges the checked folder tmp with the damaged sha12 that current names, in one rename; the damaged one,
// now under tmp's name, is renamed aside (prune.ts's TRASH pattern). A sha12 that is gone by now: a plain rename.
func swapEngine(nfd int, tmp, sha12 string) error {
	err := unix.Renameat2(nfd, tmp, nfd, sha12, unix.RENAME_EXCHANGE)
	if err == nil {
		_ = unix.Renameat(nfd, tmp, nfd, asideName())
	} else if errors.Is(err, unix.ENOENT) {
		var st unix.Stat_t
		if unix.Fstatat(nfd, tmp, &st, unix.AT_SYMLINK_NOFOLLOW) == nil {
			err = unix.Renameat(nfd, tmp, nfd, sha12)
		}
	}
	if err != nil {
		return err
	}
	return unix.Fsync(nfd)
}

// writeOwned writes b to a new file in root's work folder with owner and mode, synced
func writeOwned(p string, b []byte, own account, mode os.FileMode) error {
	f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	if err == nil {
		err = f.Chown(own.uid, own.gid)
	}
	if err == nil {
		err = f.Chmod(mode)
	}
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return err
}

// putCatalog puts Codex's model catalog into the engine's <sub> folder (640, as the installer), unless it is there with
// the same content
func putCatalog(nfd int, sub, work string, b []byte, own account) error {
	sfd, err := unix.Openat(nfd, sub, engDirFlags, 0)
	if err != nil {
		return err
	}
	defer unix.Close(sfd)
	if fd, err := unix.Openat(sfd, codexCatalogName, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_NONBLOCK|unix.O_CLOEXEC, 0); err == nil {
		f := os.NewFile(uintptr(fd), codexCatalogName)
		have, rerr := io.ReadAll(io.LimitReader(f, 16<<20))
		f.Close()
		if rerr == nil && bytes.Equal(have, b) {
			return nil
		}
	}
	tmp := filepath.Join(work, "catalog-"+sub)
	_ = os.Remove(tmp)
	if err := writeOwned(tmp, b, own, 0o640); err != nil {
		return err
	}
	if err := unix.Renameat(unix.AT_FDCWD, tmp, sfd, codexCatalogName); err != nil {
		os.Remove(tmp)
		return err
	}
	return unix.Fsync(sfd)
}

// stagedName: where a fetched engine waits before it is named <sha12>: .stage-<sha12>, root's own name, which prune.ts
// never removes (it lists it as "not an engine folder"). One fixed name per pin, so a run that finds it there (an
// exchange that waits for a quiet moment, a refused version) checks it and uses it again instead of fetching another
// copy; tidyStaged keeps it from piling up. (#1476 staged under .prune-<sha12>, prune's TRASH pattern, which prune
// removes in place by path: claimStaged takes such a folder over by a rename before it is read.)
func stagedName(l engineLock) string { return ".stage-" + l.sha12() }

// tidyStaged renames aside (prune.ts's TRASH pattern, removed a day later) every staged folder of this engine but keep
// ("" for none)
func tidyStaged(nfd int, keep string) {
	dfd, err := unix.Openat(nfd, ".", engDirFlags, 0)
	if err != nil {
		return
	}
	f := os.NewFile(uintptr(dfd), "engines")
	defer f.Close()
	// read in chunks and at most engineTidyMax names: the folder is the server account's, and a folder of millions of
	// entries must not hold root's update (what is not read now is read at a later run)
	for read := 0; read < engineTidyMax; {
		names, err := f.Readdirnames(min(256, engineTidyMax-read))
		read += len(names)
		for _, n := range names {
			if n != keep && engineStagedRe.MatchString(n) {
				_ = unix.Renameat(nfd, n, nfd, asideName())
			}
		}
		if err != nil || len(names) == 0 {
			return
		}
	}
}

// claimStaged: the pin's staged folder, read only after it is root's: an old-style .prune-<sha12> is first renamed to
// .stage-<sha12> (prune.ts removes TRASH folders in place, by path: once renamed, nothing of it is removed any more;
// a rename that loses to prune finds nothing). Then the program is hashed without following a link. True: the folder
// is there under stagedName and its program is the pin; a staged folder that is not is renamed aside.
func claimStaged(nfd int, l engineLock) bool {
	stage := stagedName(l)
	var st unix.Stat_t
	if unix.Fstatat(nfd, stage, &st, unix.AT_SYMLINK_NOFOLLOW) != nil {
		old := ".prune-" + l.sha12()
		if unix.Fstatat(nfd, old, &st, unix.AT_SYMLINK_NOFOLLOW) != nil || st.Mode&unix.S_IFMT != unix.S_IFDIR {
			return false
		}
		if unix.Renameat2(nfd, old, nfd, stage, unix.RENAME_NOREPLACE) != nil {
			return false
		}
	}
	if engineAfterClaim != nil {
		engineAfterClaim(stage)
	}
	if engineFileSum(nfd, stage, l.Name, l.Size) == l.Sha256 {
		return true
	}
	_ = unix.Renameat(nfd, stage, nfd, asideName())
	return false
}

// placeEngine moves the checked program (staged, in root's work folder) into app/engines/<name>/<stagedName>/<name>: a
// folder made in the work folder (750, the program 750, Codex's catalog 640, owner own), synced, then renamed in (a
// folder already under that name, whose program is not the pin, is renamed aside first). Returns that name.
func placeEngine(nfd int, work, staged string, l engineLock, own account) (string, error) {
	d := filepath.Join(work, "engine-dir-"+l.Name)
	if err := os.RemoveAll(d); err != nil {
		return "", err
	}
	if err := os.Mkdir(d, 0o700); err != nil {
		return "", err
	}
	p := filepath.Join(d, l.Name)
	if err := os.Rename(staged, p); err != nil {
		return "", err
	}
	f, err := os.OpenFile(p, os.O_RDONLY|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return "", err
	}
	if err = f.Chown(own.uid, own.gid); err == nil {
		if err = f.Chmod(0o750); err == nil {
			err = f.Sync()
		}
	}
	f.Close()
	if err != nil {
		return "", err
	}
	if l.Name == "codex" && l.Catalog != nil {
		if err := writeOwned(filepath.Join(d, codexCatalogName), l.Catalog, own, 0o640); err != nil {
			return "", err
		}
	}
	if err := os.Chown(d, own.uid, own.gid); err != nil {
		return "", err
	}
	if err := os.Chmod(d, 0o750); err != nil {
		return "", err
	}
	if df, err := os.Open(d); err == nil {
		_ = df.Sync()
		df.Close()
	}
	tmp := stagedName(l)
	var st unix.Stat_t
	if unix.Fstatat(nfd, tmp, &st, unix.AT_SYMLINK_NOFOLLOW) == nil {
		if err := unix.Renameat(nfd, tmp, nfd, asideName()); err != nil {
			return "", err
		}
	}
	if err := unix.Renameat(unix.AT_FDCWD, d, nfd, tmp); err != nil {
		if errors.Is(err, unix.EXDEV) {
			return "", fmt.Errorf("%v: %s and app/engines must be on one file system (as for install-linux.sh)", err, work)
		}
		return "", err
	}
	return tmp, unix.Fsync(nfd)
}

// flipEngine points current at sha12: a new link renamed over it, so current is never missing (install-linux.sh
// .current-install; this one has its own name)
func flipEngine(nfd int, sha12 string, own account) error {
	const tmp = ".current-update"
	_ = unix.Unlinkat(nfd, tmp, 0)
	if err := unix.Symlinkat(sha12, nfd, tmp); err != nil {
		return err
	}
	// the installer's owner for the link (chown -h), set through an O_PATH fd of what is under the name now, after it
	// is checked to be a link to sha12: the folder is the server account's, so the name may be swapped meanwhile, and a
	// chown by name could land on something else (a hard link)
	lfd, err := unix.Openat(nfd, tmp, unix.O_PATH|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		_ = unix.Unlinkat(nfd, tmp, 0)
		return err
	}
	var st unix.Stat_t
	buf := make([]byte, 64)
	ok := unix.Fstat(lfd, &st) == nil && st.Mode&unix.S_IFMT == unix.S_IFLNK
	if ok {
		n, rerr := unix.Readlinkat(lfd, "", buf)
		ok = rerr == nil && n > 0 && string(buf[:n]) == sha12
	}
	if !ok {
		unix.Close(lfd)
		_ = unix.Unlinkat(nfd, tmp, 0)
		return fmt.Errorf("app/engines: %s changed while current was switched", tmp)
	}
	err = unix.Fchownat(lfd, "", own.uid, own.gid, unix.AT_EMPTY_PATH)
	unix.Close(lfd)
	if err != nil {
		_ = unix.Unlinkat(nfd, tmp, 0)
		return err
	}
	if err := unix.Renameat(nfd, tmp, nfd, "current"); err != nil {
		_ = unix.Unlinkat(nfd, tmp, 0)
		return err
	}
	return unix.Fsync(nfd)
}

// ---- root/engines.json: what waits or failed (status) ----

// EngineRecord: an engine the lock of App pins (Want, Version) that is not in place, and why. Result: waiting (staged,
// for a quiet moment), failed (fetch or check; tried again), refused (a hosted tenant got another version than the pin),
// mismatch (a self-install got another version; its engine stays).
type EngineRecord struct {
	Want    string `json:"want"`
	Version string `json:"version"`
	App     string `json:"app"`
	Result  string `json:"result"`
	Detail  string `json:"detail"`
	At      string `json:"at"`
}

type engineState struct {
	Format  int                     `json:"format"`
	Engines map[string]EngineRecord `json:"engines"`
}

func readEngineState(e *env) engineState {
	s := engineState{Format: 1, Engines: map[string]EngineRecord{}}
	if b, err := readRootFile(e.root(engineStateFile), 64<<10); err == nil {
		var r engineState
		if json.Unmarshal(b, &r) == nil && r.Format == 1 && r.Engines != nil {
			s = r
		}
	}
	return s
}

func (u *updater) noteEngine(name string, r *EngineRecord) {
	s := readEngineState(u.e)
	if r == nil {
		if _, ok := s.Engines[name]; !ok {
			return
		}
		delete(s.Engines, name)
	} else {
		r.At = u.e.now().UTC().Format(time.RFC3339)
		if len(r.Detail) > 600 {
			r.Detail = r.Detail[:600]
		}
		s.Engines[name] = *r
	}
	b, _ := json.Marshal(s)
	if err := writeRootFile(u.e.root(engineStateFile), append(b, '\n'), 0o644); err != nil {
		u.res.Notes = append(u.res.Notes, "engines: cannot write root/"+engineStateFile+": "+err.Error())
	}
}

// ---- the engine script (engines.sh) ----

// engineScript: the verified bundle's engines.sh, else root's own copy ("" when neither: root files older than it)
func (u *updater) engineScript(bundleDir string) string {
	if bundleDir != "" {
		if p := filepath.Join(bundleDir, "root", engineScriptName); fileExists(p) {
			return p
		}
	}
	if p := u.e.root(engineScriptName); fileExists(p) {
		if _, err := readRootFile(p, 1<<20); err == nil {
			return p
		}
	}
	return ""
}

func runEngineScript(script string, timeout time.Duration, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, bashPath, append([]string{script}, args...)...)
	cmd.Dir = "/"
	cmd.Env = syncEnv()
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM) }
	cmd.WaitDelay = 10 * time.Second
	var out, errb bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errb
	err := cmd.Run()
	if ctx.Err() == context.DeadlineExceeded {
		return out.String(), fmt.Errorf("did not finish in %v", timeout)
	}
	if err != nil {
		why := strings.TrimSpace(errb.String())
		if i := strings.LastIndex(why, "\n"); i >= 0 {
			why = why[i+1:]
		}
		if why == "" {
			why = err.Error()
		}
		return out.String(), errors.New(why)
	}
	return out.String(), nil
}

// fetchEngineScript: engines.sh fetch (cache or download, SHA-256 and size, Codex's member, ELF of this arch)
func (u *updater) fetchEngineScript(script string, l engineLock, out string) error {
	limit := engineFetchTimeout
	if u.in.Hosted {
		// the control plane gives the whole update command 1800 s; a tenant reads the host's cache, a download is the fallback
		limit = engineFetchTimeoutHosted
	}
	msha, msize := "", ""
	if l.Name == "codex" {
		msha, msize = l.Sha256, strconv.FormatInt(l.Size, 10)
	}
	_, err := runEngineScript(script, limit, "fetch", l.Name, u.arch, l.FetchSha256, strconv.FormatInt(l.FetchSize, 10), l.URL, l.Member, msha, msize, out, engineCacheDir)
	return err
}

// versionEngineScript: engines.sh version (the engine account, bwrap, no network)
func (u *updater) versionEngineScript(script, path string) string {
	out, _ := runEngineScript(script, 2*time.Minute, "version", u.in.AgentUser, path)
	return strings.TrimSpace(out)
}

// engineOwner: the installer's owner of app/engines (the server account, the engine account's group)
func (u *updater) engineOwner() (account, error) {
	srv, err := lookupAccount(u.in.ServerUser)
	if err != nil {
		return account{}, err
	}
	gid := -1
	if g, err := user.LookupGroup(u.in.AgentUser); err == nil {
		gid, _ = strconv.Atoi(g.Gid)
	} else if a, err := lookupAccount(u.in.AgentUser); err == nil {
		gid = a.gid
	}
	if gid < 0 {
		return account{}, fmt.Errorf("the engine account %s has no group", u.in.AgentUser)
	}
	return account{uid: srv.uid, gid: gid}, nil
}

// ---- stage, flip, follow ----

// engineStage: an engine whose lock's program is in app/engines/<name>/<sha12>, not yet current (prev); or, swap set,
// in app/engines/<name>/<swap>, to be exchanged with the damaged <sha12> that current names already
type engineStage struct {
	name, sha256, sha12, prev, version, swap string
}

// stageEngines brings in, for every engine install.json names with a pin in locks, the pinned program when current is
// not it (see the top of this file). app: the version whose lock it is (records). scriptDir: the verified bundle (its
// engines.sh), "" for root's copy. Failures are notes and records, never an error.
func (u *updater) stageEngines(locks map[string]engineLock, app, scriptDir string) []engineStage {
	var out []engineStage
	names := append([]string{}, u.in.Engines...)
	sort.Strings(names)
	own, oerr := u.engOwner()
	if u.engFailed == nil {
		u.engFailed = map[string]bool{}
	}
	for _, name := range names {
		l, ok := locks[name]
		if !ok {
			continue
		}
		if oerr != nil {
			u.res.Notes = append(u.res.Notes, "engine "+name+": "+oerr.Error())
			return out
		}
		st, why, result := u.stageEngine(l, app, scriptDir, own)
		if result != "" && result != "waiting" {
			u.engFailed[l.Sha256] = true
		}
		switch {
		case why != "":
			u.res.Notes = append(u.res.Notes, "engine "+name+" "+l.Version+" (the pin of "+app+"): "+why)
			if result != "" {
				u.noteEngine(name, &EngineRecord{Want: l.Sha256, Version: l.Version, App: app, Result: result, Detail: why})
			}
		case st != nil:
			out = append(out, *st)
		default:
			u.noteEngine(name, nil) // in place
		}
	}
	return out
}

// stageEngine: nil, "" when current is the pin already; a stage; or why not (and the record's result, "" for none)
func (u *updater) stageEngine(l engineLock, app, scriptDir string, own account) (*engineStage, string, string) {
	nfd, err := openEngineDir(u.e.base, l.Name, true, own)
	if err != nil {
		return nil, err.Error(), "failed"
	}
	defer unix.Close(nfd)
	// Codex keeps a catalog its folder has (the version's, or an administrator's --codex-models) and gets the version's
	// when it has none (install-linux.sh install_engines)
	catalog := func(sub string) string {
		if l.Name != "codex" || l.Catalog == nil {
			return ""
		}
		sfd, err := unix.Openat(nfd, sub, engDirFlags, 0)
		if err != nil {
			return err.Error()
		}
		var st unix.Stat_t
		missing := unix.Fstatat(sfd, codexCatalogName, &st, unix.AT_SYMLINK_NOFOLLOW) != nil
		unix.Close(sfd)
		if missing {
			if err := putCatalog(nfd, sub, u.work, l.Catalog, own); err != nil {
				return "its model catalog could not be written: " + err.Error()
			}
		}
		return ""
	}
	// staged folders of other pins go (one per engine at most stays: this pin's)
	tidyStaged(nfd, stagedName(l))
	cur := engineTarget(nfd)
	if cur == l.sha12() && engineFileSum(nfd, cur, l.Name, l.Size) == l.Sha256 {
		tidyStaged(nfd, "")
		if why := catalog(cur); why != "" {
			return nil, why, "failed"
		}
		return nil, "", ""
	}
	st := &engineStage{name: l.Name, sha256: l.Sha256, sha12: l.sha12(), prev: cur, version: l.Version}
	if engineFileSum(nfd, l.sha12(), l.Name, l.Size) == l.Sha256 {
		// the folder is there already (the previous engine, kept for a roll-back; or staged by an earlier run)
		if why := catalog(l.sha12()); why != "" {
			return nil, why, "failed"
		}
		return st, "", ""
	}
	// one try per pin and run: the new version's lock and then (enginesAfter) the same pin as the running app's
	if u.engFailed[l.Sha256] {
		return nil, "not tried again in this run (see above)", ""
	}
	script := u.engineScript(scriptDir)
	if script == "" {
		return nil, "root has no " + engineScriptName + " to fetch it (root files older than this mycel-ctl): sudo mycel-ctl update installs them", "failed"
	}
	tmp := stagedName(l)
	if claimStaged(nfd, l) {
		// placed by an earlier run (an exchange waiting for a quiet moment, or a version it refused): claimed, checked
		// again here and used again
		if why := catalog(tmp); why != "" {
			return nil, why, "failed"
		}
		return u.checkStaged(l, nfd, tmp, cur, script, st)
	}
	// a fetch that failed a short while ago waits (the timer); an administrator's run tries again now
	if r, ok := readEngineState(u.e).Engines[l.Name]; ok && u.scheduled && r.Want == l.Sha256 && r.Result != "waiting" {
		if at, err := time.Parse(time.RFC3339, r.At); err == nil && u.e.now().Sub(at) < engineRetry {
			return nil, "not tried again before " + at.Add(engineRetry).UTC().Format(time.RFC3339) + " (last: " + r.Detail + ")", ""
		}
	}
	staged := filepath.Join(u.work, "engine-"+l.Name)
	_ = os.Remove(staged)
	if err := u.engFetch(script, l, staged); err != nil {
		os.Remove(staged)
		return nil, "not installed, the server keeps its engine: " + err.Error(), "failed"
	}
	// checked once more here: the script is the installer's, this is root's own (the size first, then no more than it)
	sum := ""
	if fi, err := os.Lstat(staged); err == nil && fi.Mode().IsRegular() && fi.Size() == l.Size {
		if f, err := os.Open(staged); err == nil {
			sum = sumExact(f, l.Size)
			f.Close()
		}
	}
	if sum != l.Sha256 {
		os.Remove(staged)
		return nil, "not installed, the server keeps its engine: the file does not match the SHA-256 and size of " + engineLockFile, "failed"
	}
	if tmp, err = placeEngine(nfd, u.work, staged, l, own); err != nil {
		return nil, "not installed, the server keeps its engine: " + err.Error(), "failed"
	}
	return u.checkStaged(l, nfd, tmp, cur, script, st)
}

// checkStaged: the staged folder tmp's version, then its name (settleEngine); the stage, or why not
func (u *updater) checkStaged(l engineLock, nfd int, tmp, cur, script string, st *engineStage) (*engineStage, string, string) {
	// --version as the engine account (install-linux.sh install_engines): on the placed file, which that account can
	// read, still under its temporary name (a refused one never becomes <sha12>; prune.ts removes it)
	got := u.engVersion(script, filepath.Join(u.e.base, "app", "engines", l.Name, tmp, l.Name))
	if got != l.Version {
		if u.in.Hosted {
			return nil, fmt.Sprintf("refused: it says version %s, the pin is %s (hosted tenants run only the pinned version); the server keeps its engine", orNone(got), l.Version), "refused"
		}
		return nil, fmt.Sprintf("not installed: it says version %s, the pin is %s (the lockdown tests ran with the pin); the server keeps its engine", orNone(got), l.Version), "mismatch"
	}
	exchange, err := settleEngine(nfd, tmp, l.sha12(), cur)
	if err != nil {
		return nil, "not installed, the server keeps its engine: " + err.Error(), "failed"
	}
	if exchange {
		st.swap = tmp
	} else if cur == l.sha12() {
		return nil, "", "" // current dangled and names the pin's folder now: in place
	}
	return st, "", ""
}

// flipEngines points each staged engine's current at its new folder; returns the ones it flipped
func (u *updater) flipEngines(st []engineStage, app string) []engineStage {
	var done []engineStage
	if len(st) == 0 {
		return nil
	}
	own, err := u.engOwner()
	if err != nil {
		return nil
	}
	for _, s := range st {
		nfd, err := openEngineDir(u.e.base, s.name, false, own)
		if err == nil {
			if s.swap != "" {
				err = swapEngine(nfd, s.swap, s.sha12)
			} else {
				err = flipEngine(nfd, s.sha12, own)
			}
			unix.Close(nfd)
		}
		if err != nil {
			u.res.Notes = append(u.res.Notes, "engine "+s.name+": switching to "+s.version+" failed, the server keeps its engine: "+err.Error())
			u.noteEngine(s.name, &EngineRecord{Want: s.sha256, Version: s.version, App: app, Result: "failed", Detail: "switching current failed: " + err.Error()})
			continue
		}
		if s.swap != "" {
			u.res.Notes = append(u.res.Notes, fmt.Sprintf("engine %s: %s (%s) installed again, the damaged folder put aside", s.name, s.version, s.sha12))
		} else {
			u.res.Notes = append(u.res.Notes, fmt.Sprintf("engine %s: %s (%s) installed, previous %s kept for a roll-back", s.name, s.version, s.sha12, orNone(s.prev)))
		}
		u.noteEngine(s.name, nil)
		done = append(done, s)
	}
	return done
}

// unflipEngines points current back at the previous folders (a switch that failed)
func (u *updater) unflipEngines(st []engineStage) {
	own, err := u.engOwner()
	if err != nil {
		return
	}
	for _, s := range st {
		// a swap put the pin back in place of a damaged folder: nothing to go back to
		if s.prev == "" || s.swap != "" {
			continue
		}
		if nfd, err := openEngineDir(u.e.base, s.name, false, own); err == nil {
			if err := flipEngine(nfd, s.prev, own); err == nil {
				u.res.Notes = append(u.res.Notes, "engine "+s.name+": back to "+s.prev+" (the switch failed)")
			}
			unix.Close(nfd)
		}
	}
}

// stageBundleEngines: before the switch to a new version (run, after the bundle verified), while the server runs
func (u *updater) stageBundleEngines(dir, v string) {
	if len(u.in.Engines) == 0 {
		return
	}
	locks, ok, err := bundleEngineLock(dir, u.arch)
	if err != nil {
		u.res.Notes = append(u.res.Notes, "engines: "+err.Error()+"; the server keeps its engines")
		return
	}
	if ok {
		u.engStaged = u.stageEngines(locks, v, dir)
	}
}

// enginesAfter (run's deferred step): the engines follow the lock of the version app/current names now. After a
// switch that is what was flipped with it (nothing to do); after a roll-back the old version's, whose folder was kept;
// on a server whose app updated itself, the new one. A flip when this run restarted nothing waits for a quiet moment.
func (u *updater) enginesAfter() {
	if u.deferred || u.turnedOff || len(u.in.Engines) == 0 || u.work == "" {
		return
	}
	v, locks, ok, err := u.runningEngineLock()
	if err != nil {
		u.res.Notes = append(u.res.Notes, "engines: the pins of the app that runs cannot be read: "+err.Error())
		return
	}
	if !ok {
		return
	}
	st := u.stageEngines(locks, v, "")
	if len(st) == 0 {
		return
	}
	if !u.res.AppUpdated {
		n, err := u.liveTurns()
		m := ""
		if u.maintenance != nil {
			m = u.maintenance()
		}
		if err != nil || n > 0 || m != "" {
			for _, s := range st {
				why := fmt.Sprintf("ready (%s), switched at the next quiet check: %d answer(s) running", s.sha12, n)
				if m != "" {
					why += ", the server's " + m
				}
				u.res.Notes = append(u.res.Notes, "engine "+s.name+" "+s.version+": "+why)
				u.noteEngine(s.name, &EngineRecord{Want: s.sha256, Version: s.version, App: v, Result: "waiting", Detail: why})
			}
			return
		}
	}
	u.flipEngines(st, v)
}

// enginesPending: the timer's cheap look (no hash, no download) whether the engines differ from the pins of the app
// that runs and may be tried now; why, or "". The lock is read unverified here: enginesAfter verifies before it acts.
func enginesPending(e *env, in *Install, arch string, now time.Time) string {
	for _, s := range engineStatuses(e, in, arch) {
		if s.InPlace {
			continue
		}
		if r := s.Record; r != nil && r.Result != "waiting" && strings.HasPrefix(r.Want, s.Want) {
			if at, err := time.Parse(time.RFC3339, r.At); err == nil && now.Sub(at) < engineRetry {
				continue
			}
		}
		return "engine " + s.Name + " is not the pin of " + s.App + " (" + s.Version + ")"
	}
	return ""
}

// ---- status ----

// EngineStatus: one engine install.json names, against the pin of the app that runs (`mycel-ctl status`).
type EngineStatus struct {
	Name      string `json:"name"`
	App       string `json:"app"`
	Version   string `json:"version"`   // the pinned version
	Want      string `json:"want"`      // the pin's <sha12>
	Installed string `json:"installed"` // current's <sha12> ("" none)
	InPlace   bool   `json:"inPlace"`
	// Broken: current names the pin's folder but its program is missing or not a regular file (no hash here: status
	// stays cheap; a program with other bytes is found by the next update run)
	Broken bool `json:"broken,omitempty"`
	// Record: why it is not in place (root/engines.json), nil when nothing was tried yet
	Record *EngineRecord `json:"record,omitempty"`
}

// engineStatuses compares current's folder name (set by root from the program's SHA-256) with the pin of the version
// app/current names (read without following a link; for display, never acted on)
func engineStatuses(e *env, in *Install, arch string) []EngineStatus {
	v := currentVersion(in.Base)
	if v == "" || !bundle.ValidVersion(v) || len(in.Engines) == 0 {
		return nil
	}
	b, err := readPlain(filepath.Join(in.Base, "app", "versions", v, engineLockFile), 1<<20)
	if err != nil {
		return nil
	}
	locks, err := parseEngineLock(b, arch, nil)
	if err != nil {
		return nil
	}
	rec := readEngineState(e)
	var out []EngineStatus
	names := append([]string{}, in.Engines...)
	sort.Strings(names)
	for _, n := range names {
		l, ok := locks[n]
		if !ok {
			continue
		}
		s := EngineStatus{Name: n, App: v, Version: l.Version, Want: l.sha12()}
		if t, err := os.Readlink(filepath.Join(in.Base, "app", "engines", n, "current")); err == nil && engineSHA12Re.MatchString(t) {
			s.Installed = t
		}
		s.InPlace = s.Installed == s.Want
		if s.InPlace {
			if fi, err := os.Lstat(filepath.Join(in.Base, "app", "engines", n, s.Installed, n)); err != nil || !fi.Mode().IsRegular() {
				s.InPlace, s.Broken = false, true
			}
		}
		if r, ok := rec.Engines[n]; ok && !s.InPlace {
			s.Record = &r
		}
		out = append(out, s)
	}
	return out
}

// engineLine: `mycel-ctl status`'s line for one engine
func engineLine(s EngineStatus) string {
	if s.InPlace {
		return fmt.Sprintf("%s %s (%s), the pin of %s", s.Name, s.Version, s.Want, s.App)
	}
	line := fmt.Sprintf("%s: NOT THE PIN of %s: installed %s, pinned %s (%s)", s.Name, s.App, orNone(s.Installed), s.Version, s.Want)
	if s.Broken {
		line = fmt.Sprintf("%s: BROKEN: current names %s (the pin of %s, %s) but its program is missing or not a file", s.Name, s.Installed, s.App, s.Version)
	}
	if r := s.Record; r != nil {
		line += "; " + r.Result + " at " + r.At + ": " + r.Detail
	} else {
		line += "; the update timer installs it in the update window, now: sudo mycel-ctl update"
	}
	return line
}

// engineCheck: TenantStatus's check engine_pin (ok, warn while an engine is not the pin, fail when a hosted tenant
// refused one); "" when no engine has a pin here
func engineCheck(st []EngineStatus) string {
	if len(st) == 0 {
		return ""
	}
	c := "ok"
	for _, s := range st {
		if s.InPlace {
			continue
		}
		if s.Record != nil && s.Record.Result == "refused" {
			return "fail"
		}
		c = "warn"
	}
	return c
}
