//go:build linux

package main

// The walk of `mycel-ctl devenv-acl` (devenvacl.go says what and why). Every folder is held open and every name is
// opened from it with O_NOFOLLOW, so a folder swapped for a link while root works is never followed: openat refuses
// the link (ELOOP or ENOTDIR) and that entry is skipped.

import (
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
		// maybe a hard link to a file outside the team folder (data/app.db) that a run of the server account made
		w.skipped++
		return
	}
	w.apply(fd, &st, false, r, procXattr(fd), "/"+joinSegs(segs))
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

func joinSegs(s []string) string {
	out := ""
	for i, x := range s {
		if i > 0 {
			out += "/"
		}
		out += x
	}
	return out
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
			if w.giveback {
				// the done pass gives back what the run made; folders above its writable ones are not its
				var st unix.Stat_t
				if unix.Fstat(cur, &st) == nil {
					saved := w.giveback
					w.giveback = false
					w.apply(cur, &st, true, ar, fdXattr(cur), "/"+joinSegs(g.segs[:i+1]))
					w.giveback = saved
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

// closeDevenv: the devenv folders this run was granted get an empty entry for the run account at their top, and the team
// folders it wrote by name (a project's, a person's) lose the run account's write on the folder itself, unless the
// grants of another run whose settings are still in devenv/run (a live run: the server removes them when it ends)
// name the same folder.
func (w *aclWalker) closeDevenv(base, id string, s *runSettings, a *runArgs) {
	still := map[string]bool{}
	done := map[string]bool{}
	if dfd, err := w.openChain([]string{"devenv", "run"}); err == nil {
		names, _ := readNames(dfd)
		unix.Close(dfd)
		for _, n := range names {
			other, ok := strings.CutSuffix(n, ".json")
			if !ok || other == id || !validRunID(other) {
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
			for _, g := range runGrants(base, other, os2, oa) {
				if len(g.segs) >= 3 && g.segs[0] == "devenv" {
					still[joinSegs(g.segs[:3])] = true
				}
			}
			for _, segs := range writtenAreaFolders(base, os2) {
				still[joinSegs(segs)] = true
			}
		}
	}
	// the team folders this run could write by name (its project, the person's folder) are r-x again, unless another
	// live run writes them too (security review H2)
	for _, segs := range writtenAreaFolders(base, s) {
		k := joinSegs(segs)
		if still[k] || done[k] {
			continue
		}
		done[k] = true
		r := teamRule(segs[1:])
		r.recurse = false
		w.doGrant(grant{segs: segs, r: r})
	}
	for _, g := range runGrants(base, id, s, a) {
		if len(g.segs) < 3 || g.segs[0] != "devenv" || !devenvOwn[g.segs[1]] || g.segs[1] == "rt" {
			continue
		}
		top := g.segs[:3]
		k := joinSegs(top)
		if still[k] || done[k] {
			continue
		}
		done[k] = true
		w.doGrant(grant{segs: append([]string{}, top...), r: rule{ok: true, deny: true}})
	}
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
		var s *runSettings
		var a *runArgs
		if b, err := w.readRunFile(id + ".json"); err != nil {
			w.note("settings: %v", err)
		} else if b != nil {
			if s, err = parseRunSettings(b); err != nil {
				w.note("%v", err)
			}
		}
		if b, err := w.readRunFile(id + ".args"); err != nil {
			w.note("arguments: %v", err)
		} else if b != nil {
			if a, err = parseRunArgs(b); err != nil {
				w.note("%v", err)
			}
		}
		if pos[0] == "run" {
			for _, g := range runGrants(e.base, id, s, a) {
				w.doGrant(g)
			}
			// srt reads its settings file and run-wrap the arguments file as the run account: those two only
			for _, n := range []string{id + ".json", id + ".args"} {
				w.doGrant(grant{segs: []string{"devenv", "run", n}, r: rule{ok: true, run: permR}, file: true})
			}
		} else {
			w.giveback = true
			for _, segs := range writableRoots(e.base, s, a) {
				g, _ := pathGrant(e.base, e.base+"/"+joinSegs(segs), true)
				g.r.own = false
				w.doGrant(g)
			}
			w.giveback = false
			// a person's own folders in devenv (home with its logins, hp, chat-home, work) close to the run account
			// again unless another live run uses them: a later run of another person that escapes srt does not find
			// them open (security review M1). The next run of this person opens them again.
			w.closeDevenv(e.base, id, s, a)
		}
	case "giveback-all":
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
