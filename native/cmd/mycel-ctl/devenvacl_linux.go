//go:build linux

package main

// The walk of `mycel-ctl devenv-acl` (devenvacl.go says what and why). Every folder is held open and every name is
// opened from it with O_NOFOLLOW, so a folder swapped for a link while root works is never followed: openat refuses
// the link (ELOOP or ENOTDIR) and that entry is skipped.

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/user"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

const (
	dirFlags  = unix.O_RDONLY | unix.O_DIRECTORY | unix.O_NOFOLLOW | unix.O_CLOEXEC | unix.O_NONBLOCK
	pathFlags = unix.O_PATH | unix.O_NOFOLLOW | unix.O_CLOEXEC
	// a folder this deep is not entered (the held descriptors of its parents stay far below the open-file limit)
	aclMaxDepth = 200
	// a run's file this big is not read (settings and arguments are a few KiB)
	runFileMax = 4 << 20
)

type aclWalker struct {
	ids      aclIDs
	baseFd   int
	giveback bool // done: entries of the run account go back to the server account
	revoke   bool // giveback-all (uninstall): the run account's entries become empty, default ACLs go
	deadline time.Time
	changed  int
	given    int
	skipped  int
	errs     []string
}

func (w *aclWalker) note(format string, a ...any) {
	if len(w.errs) < 20 {
		w.errs = append(w.errs, fmt.Sprintf(format, a...))
	}
}

func (w *aclWalker) late() bool { return !w.deadline.IsZero() && time.Now().After(w.deadline) }

// openChain opens base/<segs...> folder by folder, no link followed. The caller closes the descriptor.
func (w *aclWalker) openChain(segs []string) (int, error) {
	cur, err := unix.Dup(w.baseFd)
	if err != nil {
		return -1, err
	}
	for _, s := range segs {
		next, err := unix.Openat(cur, s, dirFlags, 0)
		unix.Close(cur)
		if err != nil {
			return -1, err
		}
		cur = next
	}
	return cur, nil
}

func getACL(get func(string, []byte) (int, error), name string) ([]aclEntry, error) {
	buf := make([]byte, 4096)
	n, err := get(name, buf)
	if errors.Is(err, unix.ENODATA) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return decodeACL(buf[:n])
}

// xattrs of one entry: through its own descriptor (a folder) or through /proc/self/fd/N of an O_PATH descriptor (a
// file: the magic link resolves to that very inode, whatever its name is now)
type xa struct {
	get    func(string, []byte) (int, error)
	set    func(string, []byte) error
	remove func(string) error
}

func fdXattr(fd int) xa {
	return xa{
		get:    func(n string, b []byte) (int, error) { return unix.Fgetxattr(fd, n, b) },
		set:    func(n string, b []byte) error { return unix.Fsetxattr(fd, n, b, 0) },
		remove: func(n string) error { return unix.Fremovexattr(fd, n) },
	}
}

func procXattr(fd int) xa {
	p := "/proc/self/fd/" + strconv.Itoa(fd)
	return xa{
		get:    func(n string, b []byte) (int, error) { return unix.Getxattr(p, n, b) },
		set:    func(n string, b []byte) error { return unix.Setxattr(p, n, b, 0) },
		remove: func(n string) error { return unix.Removexattr(p, n) },
	}
}

// apply gives one opened entry (fd: a folder's own descriptor, or a file's O_PATH one) its rule.
func (w *aclWalker) apply(fd int, st *unix.Stat_t, dir bool, r rule, x xa, where string) {
	gave := false
	if w.giveback && int(st.Uid) == w.ids.run {
		gave = true
		if err := unix.Fchownat(fd, "", w.ids.srv, w.ids.srvGid, unix.AT_EMPTY_PATH); err != nil {
			w.note("%s: give back: %v", where, err)
			return
		}
		w.given++
		st.Uid, st.Gid = uint32(w.ids.srv), uint32(w.ids.srvGid)
		// chown cleared set-id bits; the mode is read again below from what the kernel holds
		_ = unix.Fstat(fd, st)
	}
	if r.own && !w.giveback && int(st.Uid) != w.ids.run {
		if err := unix.Fchownat(fd, "", w.ids.run, w.ids.runGid, unix.AT_EMPTY_PATH); err != nil {
			w.note("%s: hand to the run: %v", where, err)
			return
		}
		_ = unix.Fstat(fd, st)
	}
	mode := st.Mode & 0o777
	cur, err := getACL(x.get, xattrAccess)
	if err != nil {
		w.note("%s: read ACL: %v", where, err)
		return
	}
	if gave {
		// the run account owned it and could add entries of its own (another account's, e.g. the engine's): the server
		// gets the file with the server's and the run account's entries only (security review L1)
		kept := cur[:0:0]
		for _, e := range cur {
			if (e.tag == aclUser || e.tag == aclGroup) && e.id != uint32(w.ids.srv) && e.id != uint32(w.ids.run) {
				continue
			}
			kept = append(kept, e)
		}
		if len(kept) != len(cur) {
			cur = kept
			// a cut ACL makes sameACL differ below, so it is written
		}
	}
	named := map[uint32]uint16{uint32(w.ids.run): r.run.bits(dir, mode)}
	if r.keep {
		for _, e := range cur {
			if e.tag == aclUser && e.id == uint32(w.ids.run) {
				named[uint32(w.ids.run)] |= e.perm
			}
		}
	}
	switch {
	case r.deny || w.revoke:
		named[uint32(w.ids.run)] = 0
	case r.own && !w.giveback:
		// the run's own folder: nobody else may write it (mycel-sandbox checks the group bits, which the mask shows)
		named = map[uint32]uint16{uint32(w.ids.run): 0, uint32(w.ids.srv): 5}
	}
	want := accessACL(cur, mode, named)
	if cur == nil || !sameACL(cur, want) {
		if err := x.set(xattrAccess, encodeACL(want)); err != nil {
			w.note("%s: set ACL: %v", where, err)
			return
		}
		w.changed++
	}
	if !dir {
		return
	}
	if r.deny || w.revoke {
		if err := x.remove(xattrDefault); err != nil && !errors.Is(err, unix.ENODATA) {
			w.note("%s: remove default ACL: %v", where, err)
		}
		return
	}
	if r.dflt || r.own {
		// what is made below inherits the run account's permission here (r-x under skills, rwx elsewhere)
		rd := r.run.bits(true, 0o777)
		if r.dfltRWX {
			rd = 7
		}
		d := defaultACL(map[uint32]uint16{uint32(w.ids.run): rd, uint32(w.ids.srv): 7})
		if curD, err := getACL(x.get, xattrDefault); err != nil || !sameACL(curD, d) {
			if err := x.set(xattrDefault, encodeACL(d)); err != nil {
				w.note("%s: set default ACL: %v", where, err)
			}
		}
	}
}

// walkDir applies rule r to the open folder fd (base/<segs...>) and, when r.recurse, to everything below it.
func (w *aclWalker) walkDir(fd int, segs []string, r rule, depth int) {
	where := "/" + joinSegs(segs)
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil || st.Mode&unix.S_IFMT != unix.S_IFDIR {
		return
	}
	w.apply(fd, &st, true, r, fdXattr(fd), where)
	if !r.recurse || (r.deny && !w.revoke) {
		return
	}
	if depth >= aclMaxDepth {
		w.note("%s: deeper than %d folders, not entered", where, aclMaxDepth)
		return
	}
	names, err := readNames(fd)
	if err != nil {
		w.note("%s: list: %v", where, err)
		return
	}
	for _, n := range names {
		if w.late() {
			w.note("time limit reached in %s", where)
			return
		}
		child := append(append([]string{}, segs...), n)
		cr := r
		cr.own = false // only the folder the rule names becomes the run's
		if child[0] == "team" {
			cr = teamRule(child[1:])
		}
		var cst unix.Stat_t
		if err := unix.Fstatat(fd, n, &cst, unix.AT_SYMLINK_NOFOLLOW); err != nil {
			continue
		}
		switch cst.Mode & unix.S_IFMT {
		case unix.S_IFDIR:
			cfd, err := unix.Openat(fd, n, dirFlags, 0)
			if err != nil {
				w.skipped++ // swapped for a link or gone meanwhile: never followed
				continue
			}
			w.walkDir(cfd, child, cr, depth+1)
			unix.Close(cfd)
		case unix.S_IFREG:
			w.file(fd, n, child, cr)
		default:
			w.skipped++ // links, sockets, fifos, devices: nothing to give
		}
	}
}

// file applies rule r to the regular file n in the open folder dfd: never a link, never a file with more than one name
func (w *aclWalker) file(dfd int, n string, segs []string, r rule) {
	fd, err := unix.Openat(dfd, n, pathFlags, 0)
	if err != nil {
		w.skipped++
		return
	}
	defer unix.Close(fd)
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil || st.Mode&unix.S_IFMT != unix.S_IFREG {
		w.skipped++
		return
	}
	if st.Nlink != 1 {
		// maybe a hard link to a file outside the team folder (data/app.db) that a run of the server account made: it
		// never gains a right here, but it loses the run account's entry and, given back, the run account's ownership
		// (review of 2ebf3988 MEDIUM-2: taking rights away is safe on any inode)
		w.stripLinked(fd, &st, "/"+joinSegs(segs))
		w.skipped++
		return
	}
	w.apply(fd, &st, false, r, procXattr(fd), "/"+joinSegs(segs))
}

// stripLinked: a file with more than one name keeps no entry of the run account, and one the run account owns goes to
// the server account in a done pass (fchownat clears set-id bits)
func (w *aclWalker) stripLinked(fd int, st *unix.Stat_t, where string) {
	if w.giveback && int(st.Uid) == w.ids.run {
		if err := unix.Fchownat(fd, "", w.ids.srv, w.ids.srvGid, unix.AT_EMPTY_PATH); err != nil {
			w.note("%s: give back: %v", where, err)
		} else {
			w.given++
			_ = unix.Fstat(fd, st)
		}
	}
	x := procXattr(fd)
	cur, err := getACL(x.get, xattrAccess)
	if err != nil || cur == nil {
		return
	}
	kept := cur[:0:0]
	found := false
	for _, e := range cur {
		if e.tag == aclUser && e.id == uint32(w.ids.run) {
			found = true
			continue
		}
		kept = append(kept, e)
	}
	if !found {
		return
	}
	if err := x.set(xattrAccess, encodeACL(accessACL(kept, st.Mode&0o777, nil))); err != nil {
		w.note("%s: drop the run account's entry: %v", where, err)
		return
	}
	w.changed++
}

// normalizeAreas: every person's, project's and group's folder is r-x to the run account on itself unless a live run
// writes it by name (`writers`), and every skills/ in it (any letter case) and team/skills are r-x all the way down,
// whatever a move or a rename brought there (a folder keeps its ACL when it moves: review of 2ebf3988 HIGH-1). Each
// run and done pass does it, under the lock.
func (w *aclWalker) normalizeAreas(writers map[string]bool) {
	// what the run account owns there goes to the server account first: an owner changes its own mode and ACL whatever
	// entry root gives it (a folder a run made in shared/ and an admin moved to projects/: review of de22665f HIGH-1)
	sg := w.giveback
	w.giveback = true
	defer func() { w.giveback = sg }()
	tfd, err := w.openChain([]string{"team"})
	if err != nil {
		return
	}
	defer unix.Close(tfd)
	for area := range areaTops {
		afd, err := unix.Openat(tfd, area, dirFlags, 0)
		if err != nil {
			continue
		}
		names, _ := readNames(afd)
		for _, n := range names {
			fd, err := unix.Openat(afd, n, dirFlags, 0)
			if err != nil {
				continue // a file, a link, gone: not a folder of the area
			}
			segs := []string{"team", area, n}
			var st unix.Stat_t
			if unix.Fstat(fd, &st) == nil {
				r := teamRule(segs[1:])
				r.recurse, r.keep = false, false
				if writers[joinSegs(segs)] {
					// a live run writes it by name: its write stays
					r.run, r.keep = permRWX, true
				}
				w.apply(fd, &st, true, r, fdXattr(fd), "/"+joinSegs(segs))
			}
			inner, _ := readNames(fd)
			for _, c := range inner {
				if !strings.EqualFold(c, "skills") {
					continue
				}
				if cfd, err := unix.Openat(fd, c, dirFlags, 0); err == nil {
					cs := append(append([]string{}, segs...), c)
					w.walkDir(cfd, cs, teamRule(cs[1:]), len(cs))
					unix.Close(cfd)
				}
			}
			unix.Close(fd)
		}
		unix.Close(afd)
	}
	tnames, _ := readNames(tfd)
	for _, c := range tnames {
		if strings.EqualFold(c, "skills") {
			if cfd, err := unix.Openat(tfd, c, dirFlags, 0); err == nil {
				w.walkDir(cfd, []string{"team", c}, teamRule([]string{c}), 2)
				unix.Close(cfd)
			}
		}
	}
}

func readNames(fd int) ([]string, error) {
	d, err := unix.Dup(fd)
	if err != nil {
		return nil, err
	}
	f := os.NewFile(uintptr(d), "dir")
	defer f.Close()
	if _, err := unix.Seek(d, 0, io.SeekStart); err != nil {
		return nil, err
	}
	return f.Readdirnames(-1)
}

// doGrant works on one granted path: its ancestors get what lets the run pass through, then the path itself.
func (w *aclWalker) doGrant(g grant) {
	cur, err := unix.Dup(w.baseFd)
	if err != nil {
		w.note("dup: %v", err)
		return
	}
	defer func() { unix.Close(cur) }()
	last := len(g.segs) - 1
	if g.file {
		last--
	}
	for i := 0; i <= last; i++ {
		next, err := unix.Openat(cur, g.segs[i], dirFlags, 0)
		if err != nil {
			if !errors.Is(err, unix.ENOENT) {
				w.note("/%s: %v", joinSegs(g.segs[:i+1]), err)
			}
			return
		}
		unix.Close(cur)
		cur = next
		if i < len(g.segs)-1 {
			ar := ancestorRule(g.segs[:i+1])
			if w.giveback || w.revoke {
				// the done pass gives back what the run made, and closing a folder takes the run account's entries
				// from it; the folders above are not the run's and keep their pass-through
				var st unix.Stat_t
				if unix.Fstat(cur, &st) == nil {
					sg, sr := w.giveback, w.revoke
					w.giveback, w.revoke = false, false
					w.apply(cur, &st, true, ar, fdXattr(cur), "/"+joinSegs(g.segs[:i+1]))
					w.giveback, w.revoke = sg, sr
				}
				continue
			}
			var st unix.Stat_t
			if unix.Fstat(cur, &st) == nil {
				w.apply(cur, &st, true, ar, fdXattr(cur), "/"+joinSegs(g.segs[:i+1]))
			}
			// team/.system next to the team folder keeps refusing the run account (the server may have made it anew)
			if i == 0 && g.segs[0] == "team" {
				w.denySystem(cur)
			}
		}
	}
	if g.file {
		w.file(cur, g.segs[len(g.segs)-1], g.segs, g.r)
		return
	}
	w.walkDir(cur, g.segs, g.r, len(g.segs))
}

// closeAfter: what one run opened closes again when no other live run needs it (security review M1, review of #951
// HIGH 2 and LOW G): the team folders it wrote by name (a project's, a person's) lose the run account's write on the
// folder itself and their skills/ is no longer held, and its own devenv folders (home with its logins, hp, chat-home,
// work, its rt folder) lose every entry of the run account, all the way down, so a run that overlapped and still holds
// a folder open inside cannot change anything there either. `others`: the live runs' grants (liveOthers).
func (w *aclWalker) closeAfter(base string, s *runSettings, a *runArgs, id string, still map[string]bool) {
	done := map[string]bool{}
	for _, segs := range writtenAreaFolders(base, s) {
		k := joinSegs(segs)
		if still[k] || done[k] {
			continue
		}
		done[k] = true
		r := teamRule(segs[1:])
		r.recurse = false
		w.doGrant(grant{segs: segs, r: r})
		if fd, err := w.openChain(segs); err == nil {
			w.releaseSkills(fd, "/"+k)
			unix.Close(fd)
		}
	}
	for _, g := range runGrants(base, id, s, a) {
		if len(g.segs) < 3 || g.segs[0] != "devenv" || !devenvOwn[g.segs[1]] {
			continue
		}
		top := append([]string{}, g.segs[:3]...)
		k := joinSegs(top)
		if still[k] || done[k] {
			continue
		}
		done[k] = true
		sg, sr := w.giveback, w.revoke
		w.giveback, w.revoke = true, true
		w.doGrant(grant{segs: top, r: rule{ok: true, recurse: true}})
		w.giveback, w.revoke = sg, sr
	}
}

// liveOthers: the folders the other live runs were granted (their records, else their files in devenv/run): devenv
// tops and team folders they write by name. A run whose unit is gone is not live (pruneStale closes what it left).
func (w *aclWalker) liveOthers(base, id string) map[string]bool {
	still := map[string]bool{}
	add := func(other string, s *runSettings, a *runArgs) {
		for _, g := range runGrants(base, other, s, a) {
			if len(g.segs) >= 3 && g.segs[0] == "devenv" {
				still[joinSegs(g.segs[:3])] = true
			}
		}
		for _, segs := range writtenAreaFolders(base, s) {
			still[joinSegs(segs)] = true
		}
	}
	seen := map[string]bool{id: true}
	for _, r := range w.records() {
		if seen[r.id] || !r.live() {
			continue
		}
		seen[r.id] = true
		add(r.id, r.settings, r.args)
	}
	if dfd2, err := w.openChain([]string{"devenv", "run"}); err == nil {
		defer unix.Close(dfd2)
		names, _ := readNames(dfd2)
		for _, n := range names {
			other, ok := strings.CutSuffix(n, ".json")
			if !ok || seen[other] || !validRunID(other) {
				continue
			}
			// a settings file with no record of root's (a run of an older pass, or one the server never removed after a
			// crash) counts only while a run could still live (RuntimeMaxSec is about 8 hours; review LOW-3)
			var fst unix.Stat_t
			if unix.Fstatat(dfd2, n, &fst, unix.AT_SYMLINK_NOFOLLOW) != nil || time.Since(time.Unix(fst.Mtim.Sec, 0)) > 9*time.Hour {
				continue
			}
			var os2 *runSettings
			var oa *runArgs
			if b, err := w.readRunFile(other + ".json"); err == nil && b != nil {
				os2, _ = parseRunSettings(b)
			}
			if b, err := w.readRunFile(other + ".args"); err == nil && b != nil {
				oa, _ = parseRunArgs(b)
			}
			add(other, os2, oa)
		}
	}
	return still
}

// ---------------- the record of a run's grants (root's own, review of #951 MEDIUM C) ----------------

// The server removes a run's settings file as soon as its exit file is there, which a run that escaped srt can write
// early, so the done pass might find nothing to close. The run pass keeps what it read in <base>/root/devenv-runs/
// (root's, not reachable by a run or the server), with the run's cgroup: the done pass closes from it, and a record
// whose cgroup is gone (a unit that ended without its done pass, a reboot) is closed by the next pass.
const recordsDir = "devenv-runs"

type runRecord struct {
	id       string
	settings *runSettings
	args     *runArgs
	cgroup   string
}

type recordFile struct {
	Settings string `json:"settings"`
	Args     string `json:"args"`
	Cgroup   string `json:"cgroup"`
}

// live: its cgroup is still there. A record with no cgroup (the pass did not run in a unit: tests) counts as live.
func (r runRecord) live() bool {
	if r.cgroup == "" {
		return true
	}
	_, err := os.Lstat("/sys/fs/cgroup" + r.cgroup)
	return err == nil
}

// ownCgroup: the cgroup v2 path of this process ("/<slice>/trina-dev@<id>.service" in a run's ExecStartPre); "" when
// not in a unit of its own.
func ownCgroup(id string) string {
	b, err := os.ReadFile("/proc/self/cgroup")
	if err != nil {
		return ""
	}
	for _, l := range strings.Split(string(b), "\n") {
		if p, ok := strings.CutPrefix(l, "0::"); ok && strings.Contains(p, id) && strings.HasPrefix(p, "/") && !strings.Contains(p, "..") {
			return p
		}
	}
	return ""
}

func (w *aclWalker) recordsFd(create bool) (int, error) {
	rfd, err := w.openChain([]string{"root"})
	if err != nil {
		return -1, err
	}
	defer unix.Close(rfd)
	if create {
		if err := unix.Mkdirat(rfd, recordsDir, 0o700); err != nil && !errors.Is(err, unix.EEXIST) {
			return -1, err
		}
	}
	return unix.Openat(rfd, recordsDir, dirFlags, 0)
}

func (w *aclWalker) writeRecord(id string, settings, args []byte) {
	dfd, err := w.recordsFd(true)
	if err != nil {
		w.note("record: %v", err)
		return
	}
	defer unix.Close(dfd)
	var st unix.Stat_t
	if unix.Fstat(dfd, &st) != nil || st.Uid != 0 {
		w.note("record: root/%s is not root's", recordsDir)
		return
	}
	b, _ := json.Marshal(recordFile{Settings: string(settings), Args: string(args), Cgroup: ownCgroup(id)})
	tmp := id + ".tmp"
	_ = unix.Unlinkat(dfd, tmp, 0)
	fd, err := unix.Openat(dfd, tmp, unix.O_WRONLY|unix.O_CREAT|unix.O_EXCL|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		w.note("record: %v", err)
		return
	}
	_, err = unix.Write(fd, b)
	unix.Close(fd)
	if err == nil {
		err = unix.Renameat(dfd, tmp, dfd, id+".json")
	}
	if err != nil {
		w.note("record: %v", err)
	}
}

func (w *aclWalker) readRecord(dfd int, id string) (runRecord, bool) {
	fd, err := unix.Openat(dfd, id+".json", unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if err != nil {
		return runRecord{}, false
	}
	f := os.NewFile(uintptr(fd), id)
	defer f.Close()
	var st unix.Stat_t
	if unix.Fstat(fd, &st) != nil || st.Mode&unix.S_IFMT != unix.S_IFREG || st.Uid != 0 || st.Size > 2*runFileMax {
		return runRecord{}, false
	}
	b, err := io.ReadAll(io.LimitReader(f, 2*runFileMax))
	if err != nil {
		return runRecord{}, false
	}
	var rf recordFile
	if json.Unmarshal(b, &rf) != nil {
		return runRecord{}, false
	}
	r := runRecord{id: id, cgroup: rf.Cgroup}
	if rf.Settings != "" {
		r.settings, _ = parseRunSettings([]byte(rf.Settings))
	}
	if rf.Args != "" {
		r.args, _ = parseRunArgs([]byte(rf.Args))
	}
	return r, true
}

func (w *aclWalker) records() []runRecord {
	dfd, err := w.recordsFd(false)
	if err != nil {
		return nil
	}
	defer unix.Close(dfd)
	names, _ := readNames(dfd)
	var out []runRecord
	for _, n := range names {
		id, ok := strings.CutSuffix(n, ".json")
		if !ok || !validRunID(id) {
			continue
		}
		if r, ok := w.readRecord(dfd, id); ok {
			out = append(out, r)
		}
	}
	return out
}

func (w *aclWalker) dropRecord(id string) {
	if dfd, err := w.recordsFd(false); err == nil {
		_ = unix.Unlinkat(dfd, id+".json", 0)
		unix.Close(dfd)
	}
}

// finish: the done pass of one run: what it made goes back to the server account, then what it opened closes unless
// another live run needs it, then its record goes.
func (w *aclWalker) finish(base, id string, s *runSettings, a *runArgs) {
	still := w.liveOthers(base, id)
	w.giveback = true
	for _, segs := range writableRoots(base, s, a) {
		g, _ := pathGrant(base, base+"/"+joinSegs(segs), true)
		g.r.own = false
		if len(segs) == 3 && segs[0] == "team" && isAreaFolder(segs[1:]) && !still[joinSegs(segs)] {
			// the folder itself is r-x again (closeAfter); what is in it goes back
			g.r = teamRule(segs[1:])
		}
		w.doGrant(g)
	}
	w.giveback = false
	w.closeAfter(base, s, a, id, still)
	w.dropRecord(id)
}

// pruneStale: records of runs whose unit is gone without a done pass are finished now.
func (w *aclWalker) pruneStale(base, self string) {
	for _, r := range w.records() {
		if r.id != self && !r.live() {
			w.finish(base, r.id, r.settings, r.args)
		}
	}
}

// ---------------- a skills folder held in place (review of #951 HIGH A) ----------------

// holdSkills: a run that writes a person's, project's or group's folder by name may rename, remove and make names in
// it, and a rename in the same folder needs no write on what is renamed, so its skills/ (read-only to the run account)
// could still be swapped for a folder of the run's own. Root binds each folder named skills (any letter case) there
// onto itself: a mount point cannot be renamed, removed or replaced, by anyone, until the done pass lets it go. The
// server still writes in it (only the name is held). False when the folder has no skills/ (the server makes an empty
// one for the run, placeholders.ts holdSkillFolders): then the run gets no write on the folder itself.
func (w *aclWalker) holdSkills(topFd int, where string) bool {
	names, err := readNames(topFd)
	if err != nil {
		w.note("%s: list: %v", where, err)
		return false
	}
	var top unix.Statx_t
	if err := unix.Statx(topFd, "", unix.AT_EMPTY_PATH, unix.STATX_MNT_ID, &top); err != nil {
		w.note("%s: statx: %v", where, err)
		return false
	}
	held := false
	for _, n := range names {
		if !strings.EqualFold(n, "skills") {
			continue
		}
		var x unix.Statx_t
		if err := unix.Statx(topFd, n, unix.AT_SYMLINK_NOFOLLOW, unix.STATX_MNT_ID|unix.STATX_TYPE, &x); err != nil {
			continue
		}
		if uint32(x.Mode)&unix.S_IFMT != unix.S_IFDIR {
			w.note("%s/%s is not a folder: the folder takes no write", where, n)
			return false
		}
		if x.Mnt_id == top.Mnt_id {
			tree, err := unix.OpenTree(topFd, n, unix.OPEN_TREE_CLONE|unix.OPEN_TREE_CLOEXEC|unix.AT_SYMLINK_NOFOLLOW)
			if err != nil {
				w.note("%s/%s: hold: %v", where, n, err)
				return false
			}
			err = unix.MoveMount(tree, "", topFd, n, unix.MOVE_MOUNT_F_EMPTY_PATH)
			unix.Close(tree)
			if err != nil {
				w.note("%s/%s: hold: %v", where, n, err)
				return false
			}
		}
		if n == "skills" {
			held = true
		}
	}
	return held
}

// releaseSkills: the folder's skills/ (any letter case) is no longer held (every bind a pass put there).
func (w *aclWalker) releaseSkills(topFd int, where string) {
	var top unix.Statx_t
	if unix.Statx(topFd, "", unix.AT_EMPTY_PATH, unix.STATX_MNT_ID, &top) != nil {
		return
	}
	for i := 0; i < 32; i++ {
		names, _ := readNames(topFd)
		any := false
		for _, n := range names {
			if !strings.EqualFold(n, "skills") {
				continue
			}
			var x unix.Statx_t
			if unix.Statx(topFd, n, unix.AT_SYMLINK_NOFOLLOW, unix.STATX_MNT_ID, &x) != nil || x.Mnt_id == top.Mnt_id {
				continue
			}
			if err := unix.Unmount("/proc/self/fd/"+strconv.Itoa(topFd)+"/"+n, unix.MNT_DETACH|unix.UMOUNT_NOFOLLOW); err != nil {
				w.note("%s/%s: let go: %v", where, n, err)
				return
			}
			any = true
		}
		if !any {
			return
		}
	}
}

// lock: one pass at a time (a pass reads an ACL, then writes it: two at once could undo each other's change)
func (w *aclWalker) lock() (func(), error) {
	rfd, err := w.openChain([]string{"root"})
	if err != nil {
		return nil, err
	}
	defer unix.Close(rfd)
	fd, err := unix.Openat(rfd, "devenv-acl.lock", unix.O_RDWR|unix.O_CREAT|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0o600)
	if err != nil {
		return nil, err
	}
	if err := unix.Flock(fd, unix.LOCK_EX); err != nil {
		unix.Close(fd)
		return nil, err
	}
	return func() { unix.Close(fd) }, nil
}

// denySystem: team/.system (history and trash) refuses the run account, whatever its mode or the default ACL above
func (w *aclWalker) denySystem(teamFd int) {
	fd, err := unix.Openat(teamFd, ".system", dirFlags, 0)
	if err != nil {
		return
	}
	defer unix.Close(fd)
	var st unix.Stat_t
	if unix.Fstat(fd, &st) == nil {
		w.apply(fd, &st, true, teamRule([]string{".system"}), fdXattr(fd), "/team/.system")
	}
}

// readRunFile reads <base>/devenv/run/<name>: the server account's regular file, no link, at most runFileMax bytes.
// nil when it is not there.
func (w *aclWalker) readRunFile(name string) ([]byte, error) {
	dfd, err := w.openChain([]string{"devenv", "run"})
	if err != nil {
		if errors.Is(err, unix.ENOENT) {
			return nil, nil
		}
		return nil, err
	}
	defer unix.Close(dfd)
	fd, err := unix.Openat(dfd, name, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if errors.Is(err, unix.ENOENT) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	f := os.NewFile(uintptr(fd), name)
	defer f.Close()
	var st unix.Stat_t
	if err := unix.Fstat(fd, &st); err != nil {
		return nil, err
	}
	if st.Mode&unix.S_IFMT != unix.S_IFREG || int(st.Uid) != w.ids.srv || st.Size > runFileMax {
		return nil, fmt.Errorf("devenv/run/%s is not a small regular file of the server account", name)
	}
	return io.ReadAll(io.LimitReader(f, runFileMax))
}

func cmdDevenvACL(e *env, args []string) (int, error) {
	pos, rest := positional(args)
	fs := flag.NewFlagSet("devenv-acl", flag.ContinueOnError)
	e.flags(fs)
	runUID := fs.Int("run-uid", -1, "the run account's uid")
	srvUID := fs.Int("server-uid", -1, "the server account's uid")
	srvGID := fs.Int("server-gid", -1, "the server account's group")
	limit := fs.Duration("limit", 0, "stop after this long (0: none)")
	if err := fs.Parse(rest); err != nil {
		return 2, usageError{err.Error()}
	}
	pos = append(pos, fs.Args()...)
	if len(pos) < 1 {
		return 2, usageError{"devenv-acl setup|run <runId>|done <runId>|giveback-all|probe"}
	}
	if err := requireRoot(); err != nil {
		return 2, err
	}
	if err := checkBase(e.base); err != nil {
		return 1, err
	}
	ids := aclIDs{run: *runUID, runGid: *runUID, srv: *srvUID, srvGid: *srvGID}
	// the run account's own group (install-srt.sh makes it with its own group; its gid need not equal its uid)
	if u, err := user.LookupId(strconv.Itoa(*runUID)); err == nil {
		if g, err := strconv.Atoi(u.Gid); err == nil && g > 0 {
			ids.runGid = g
		}
	}
	if ids.run < 1 || ids.srv < 1 || ids.srvGid < 1 || ids.run == ids.srv || ids.run > 65534 || ids.srv > 65534 {
		return 2, usageError{"--run-uid, --server-uid and --server-gid: two different system accounts"}
	}
	baseFd, err := unix.Open(e.base, dirFlags, 0)
	if err != nil {
		return 1, err
	}
	defer unix.Close(baseFd)
	w := &aclWalker{ids: ids, baseFd: baseFd}
	if pos[0] != "probe" {
		unlock, err := w.lock()
		if err != nil {
			return 1, fmt.Errorf("devenv-acl lock: %v", err)
		}
		defer unlock()
	}
	// the time limit counts from when this pass has the lock (review of de22665f LOW-3)
	if *limit > 0 {
		w.deadline = time.Now().Add(*limit)
	}
	switch pos[0] {
	case "probe":
		// does the team folder's file system take POSIX ACLs? (install-srt.sh, before anything changes)
		fd, err := w.openChain([]string{"team"})
		if err != nil {
			return 1, err
		}
		defer unix.Close(fd)
		if _, err := getACL(fdXattr(fd).get, xattrAccess); err != nil {
			return 1, fmt.Errorf("the team folder's file system does not take POSIX ACLs: %v", err)
		}
		cur, _ := getACL(fdXattr(fd).get, xattrAccess)
		var st unix.Stat_t
		if err := unix.Fstat(fd, &st); err != nil {
			return 1, err
		}
		if cur == nil {
			// write the ACL the mode already says: no change, but EOPNOTSUPP shows here
			if err := unix.Fsetxattr(fd, xattrAccess, encodeACL(accessACL(nil, st.Mode&0o777, nil)), 0); err != nil {
				return 1, fmt.Errorf("the team folder's file system does not take POSIX ACLs: %v", err)
			}
		}
		fmt.Fprintln(e.stdout, "acl-ok")
		return 0, nil
	case "setup":
		w.doGrant(grant{segs: []string{"team"}, r: rule{ok: true, run: permRX, dflt: true, recurse: true}})
		w.doGrant(grant{segs: []string{"devenv"}, r: rule{ok: true, run: permRX}})
		for k := range devenvOwn {
			w.doGrant(grant{segs: []string{"devenv", k}, r: rule{ok: true, run: permRX}})
		}
		for k := range devenvLogs {
			w.doGrant(grant{segs: []string{"devenv", k}, r: rule{ok: true, run: permRX}})
		}
		w.doGrant(grant{segs: []string{"devenv", "run"}, r: rule{ok: true, run: permX}})
		w.doGrant(grant{segs: []string{"devenv", "guard"}, r: rule{ok: true, run: permRX}})
		w.doGrant(grant{segs: []string{"devenv", "stage"}, r: rule{ok: true, run: permRX}})
		w.doGrant(grant{segs: []string{"devenv", "bin"}, r: rule{ok: true, run: permRX, recurse: true}})
	case "run", "done":
		if len(pos) != 2 || !validRunID(pos[1]) {
			return 2, usageError{"devenv-acl " + pos[0] + " <runId of 16 letters or digits>"}
		}
		id := pos[1]
		// what an earlier run left open without its done pass (its unit is gone) closes first
		w.pruneStale(e.base, id)
		var s *runSettings
		var a *runArgs
		var sb, ab []byte
		rec, hasRec := runRecord{}, false
		if pos[0] == "done" {
			// the run pass's own record: the server may have removed the run's files already (review of #951 MEDIUM C)
			if dfd, err := w.recordsFd(false); err == nil {
				rec, hasRec = w.readRecord(dfd, id)
				unix.Close(dfd)
			}
		}
		if hasRec {
			s, a = rec.settings, rec.args
		} else {
			if b, err := w.readRunFile(id + ".json"); err != nil {
				w.note("settings: %v", err)
			} else if b != nil {
				sb = b
				if s, err = parseRunSettings(b); err != nil {
					w.note("%v", err)
				}
			}
			if b, err := w.readRunFile(id + ".args"); err != nil {
				w.note("arguments: %v", err)
			} else if b != nil {
				ab = b
				if a, err = parseRunArgs(b); err != nil {
					w.note("%v", err)
				}
			}
		}
		if pos[0] == "run" {
			// recorded before anything opens: the done pass closes exactly this
			w.writeRecord(id, sb, ab)
			// whatever a move brought into an area or a skills folder since the last pass is set straight first
			// (this run's own folders get their write below, only when their skills/ is held)
			w.normalizeAreas(w.liveOthers(e.base, id))
			// a person's, project's or group's folder the run writes by name: its skills/ is held in place first; a
			// folder whose skills/ cannot be held gets no write on itself (review of #951 HIGH A)
			noWrite := map[string]bool{}
			for _, segs := range writtenAreaFolders(e.base, s) {
				fd, err := w.openChain(segs)
				if err != nil {
					continue
				}
				if !w.holdSkills(fd, "/"+joinSegs(segs)) {
					noWrite[joinSegs(segs)] = true
				}
				unix.Close(fd)
			}
			for _, g := range runGrants(e.base, id, s, a) {
				if noWrite[joinSegs(g.segs)] {
					g.r.run, g.r.keep = permRX, true
				}
				w.doGrant(g)
			}
			// srt reads its settings file and run-wrap the arguments file as the run account: those two only
			for _, n := range []string{id + ".json", id + ".args"} {
				w.doGrant(grant{segs: []string{"devenv", "run", n}, r: rule{ok: true, run: permR}, file: true})
			}
		} else {
			// what the run made goes back to the server account; what it opened closes unless another live run
			// needs it (security review M1, review of #951 HIGH 2 and LOW G)
			// the folders' own entries first (no time limit there), then what the run made
			w.normalizeAreas(w.liveOthers(e.base, id))
			w.finish(e.base, id, s, a)
		}
	case "giveback-all":
		// every run's held skills/ is let go and its record dropped (uninstall, or a switch that did not happen)
		for _, r := range w.records() {
			for _, segs := range writtenAreaFolders(e.base, r.settings) {
				if fd, err := w.openChain(segs); err == nil {
					w.releaseSkills(fd, "/"+joinSegs(segs))
					unix.Close(fd)
				}
			}
			w.dropRecord(r.id)
		}
		w.giveback = true
		w.revoke = true
		w.doGrant(grant{segs: []string{"team"}, r: rule{ok: true, run: permRX, dflt: true, recurse: true}})
		w.doGrant(grant{segs: []string{"devenv"}, r: rule{ok: true, run: permX, recurse: true}})
	default:
		return 2, usageError{"devenv-acl setup|run <runId>|done <runId>|giveback-all|probe"}
	}
	fmt.Fprintf(e.stdout, "devenv-acl %s: %d changed, %d given back, %d skipped\n", pos[0], w.changed, w.given, w.skipped)
	if len(w.errs) > 0 {
		for _, m := range w.errs {
			fmt.Fprintln(e.stderr, "devenv-acl: "+m)
		}
		return 1, fmt.Errorf("%d problem(s)", len(w.errs))
	}
	return 0, nil
}
