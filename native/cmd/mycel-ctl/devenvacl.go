package main

// The dev environment's run account (docs/decisions/20261202-devenv-run-account.md). On a Linux server with systemd a
// box_shell run is an instance of trina-dev@.service that runs as its own account (axrun), not as the server account:
// a run that escapes srt reaches the team files and its own folders, never data/ (the database), secrets/, config/ or
// the engine's folders. axrun gets the team files and the run's folders through POSIX ACLs that root sets here:
//
//	mycel-ctl devenv-acl setup --base B --run-uid R --server-uid S --server-gid G
//	    install-srt.sh, once per install and on every update (idempotent): team/ and every entry below it, the folders
//	    of devenv/ a run goes through. team/.system gets an entry that refuses axrun.
//	mycel-ctl devenv-acl run <runId> --base B ...      (the template's ExecStartPre=+, as root)
//	    the run's own folders and files, read from the settings and arguments files the server wrote for it: what
//	    the server made since the last pass gets the axrun entry and a mask that lets it through.
//	mycel-ctl devenv-acl done <runId> --base B ...     (the template's ExecStopPost=+, as root)
//	    every entry the run made (owned by axrun) in the folders it could write goes back to the server account, so the
//	    server can read, replace, move and delete it, whatever mode the run gave it. In the run's own devenv folders (a
//	    home, work) a file the run gave more than one name stays the run account's, with the server's entry (stripLinked:
//	    a later pass never grants on such a file); under team/ it goes back like everything else.
//	A pass also takes a settings path that names one file: the access pass of what the server made while a run lives
//	(server/src/devenv/srt/system.ts refreshAccess, a run of /bin/true).
//	mycel-ctl devenv-acl giveback-all --base B ...     (uninstall-srt.sh): the same for team/ and devenv/ as a whole.
//
// Root never follows a link here (review finding 1: a run that is still the server account, before the switch, can
// plant links in the team folder). Every name is opened from a held folder with O_NOFOLLOW; an ACL is set through the
// descriptor (folders) or /proc/self/fd/N of an O_PATH descriptor (files); a file with more than one name is never
// changed (it may be a hard link to data/app.db that such a run made); a link, socket, fifo or device is skipped.
//
// This file holds what does not touch the disk (ACL bytes, the policy, path checks); devenvacl_linux.go the walk.

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
)

// POSIX ACL entry tags and the xattr format (linux/posix_acl_xattr.h)
const (
	aclUserObj  uint16 = 0x01
	aclUser     uint16 = 0x02
	aclGroupObj uint16 = 0x04
	aclGroup    uint16 = 0x08
	aclMask     uint16 = 0x10
	aclOther    uint16 = 0x20

	aclXattrVersion uint32 = 2
	aclUndefinedID  uint32 = 0xffffffff

	xattrAccess  = "system.posix_acl_access"
	xattrDefault = "system.posix_acl_default"
)

type aclEntry struct {
	tag  uint16
	perm uint16
	id   uint32
}

// encodeACL: the xattr bytes, entries in the order the kernel requires (posix_acl_valid).
func encodeACL(es []aclEntry) []byte {
	sortACL(es)
	b := make([]byte, 4+8*len(es))
	binary.LittleEndian.PutUint32(b, aclXattrVersion)
	for i, e := range es {
		o := 4 + 8*i
		binary.LittleEndian.PutUint16(b[o:], e.tag)
		binary.LittleEndian.PutUint16(b[o+2:], e.perm)
		binary.LittleEndian.PutUint32(b[o+4:], e.id)
	}
	return b
}

func decodeACL(b []byte) ([]aclEntry, error) {
	if len(b) < 4 || (len(b)-4)%8 != 0 || binary.LittleEndian.Uint32(b) != aclXattrVersion {
		return nil, errors.New("not a POSIX ACL")
	}
	es := make([]aclEntry, 0, (len(b)-4)/8)
	for o := 4; o < len(b); o += 8 {
		es = append(es, aclEntry{binary.LittleEndian.Uint16(b[o:]), binary.LittleEndian.Uint16(b[o+2:]), binary.LittleEndian.Uint32(b[o+4:])})
	}
	return es, nil
}

func sortACL(es []aclEntry) {
	sort.SliceStable(es, func(i, j int) bool {
		if es[i].tag != es[j].tag {
			return es[i].tag < es[j].tag
		}
		return es[i].id < es[j].id
	})
}

// Permissions of one named entry: read, write, and execute (search for a folder). execIfX: execute only for a folder
// or a file with an execute bit (setfacl's X).
type aclPerm struct {
	r, w, x bool
	execIfX bool
}

var (
	permNone = aclPerm{}
	permX    = aclPerm{x: true}          // pass through a folder, nothing else
	permR    = aclPerm{r: true}          // read one file
	permRW   = aclPerm{r: true, w: true} // a run's output file
	permRX   = aclPerm{r: true, x: true, execIfX: true}
	permRWX  = aclPerm{r: true, w: true, x: true, execIfX: true}
)

func (p aclPerm) bits(dir bool, mode uint32) uint16 {
	var v uint16
	if p.r {
		v |= 4
	}
	if p.w {
		v |= 2
	}
	if p.x && (!p.execIfX || dir || mode&0o111 != 0) {
		v |= 1
	}
	return v
}

// accessACL: the access ACL an entry gets. cur is its ACL now (nil: none, then the mode says it all). named: the
// entries this policy owns (uid -> perm); every other named entry already there stays. The mask is the union of the
// group-class entries, so no named entry is cut by it.
func accessACL(cur []aclEntry, mode uint32, named map[uint32]uint16) []aclEntry {
	uo, go_, oth := uint16(mode>>6&7), uint16(mode>>3&7), uint16(mode&7)
	var out []aclEntry
	if cur != nil {
		for _, e := range cur {
			switch e.tag {
			case aclGroupObj:
				go_ = e.perm
			case aclUser:
				if _, ours := named[e.id]; !ours {
					out = append(out, e)
				}
			case aclGroup:
				out = append(out, e)
			}
		}
	}
	for id, p := range named {
		out = append(out, aclEntry{aclUser, p, id})
	}
	mask := go_
	for _, e := range out {
		mask |= e.perm
	}
	out = append(out, aclEntry{aclUserObj, uo, aclUndefinedID}, aclEntry{aclGroupObj, go_, aclUndefinedID},
		aclEntry{aclMask, mask, aclUndefinedID}, aclEntry{aclOther, oth, aclUndefinedID})
	sortACL(out)
	return out
}

// defaultACL: what a new entry in a folder inherits. The owner keeps rwx (the mode the creator asks for still caps it
// through the mask), the group and others nothing, the server and the run account read and write.
func defaultACL(named map[uint32]uint16) []aclEntry {
	out := []aclEntry{{aclUserObj, 7, aclUndefinedID}, {aclGroupObj, 0, aclUndefinedID}, {aclOther, 0, aclUndefinedID}}
	mask := uint16(0)
	for id, p := range named {
		out = append(out, aclEntry{aclUser, p, id})
		mask |= p
	}
	out = append(out, aclEntry{aclMask, mask, aclUndefinedID})
	sortACL(out)
	return out
}

func sameACL(a, b []aclEntry) bool {
	if len(a) != len(b) {
		return false
	}
	a, b = append([]aclEntry{}, a...), append([]aclEntry{}, b...)
	sortACL(a)
	sortACL(b)
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// ---------------- the policy: which entry of <base> gets what ----------------

// aclIDs: the accounts of one install.
type aclIDs struct {
	run, runGid, srv, srvGid int
}

// areaTops are the team folder's areas whose own entry a run may not change (review finding 4: write on team/ itself
// would let axrun rename .system and make its own). A run writes in the folders below them.
var areaTops = map[string]bool{"users": true, "projects": true, "groups": true}

// devenv kinds: the folders under <base>/devenv and what a run gets in its own sub-folder of each
var (
	devenvOwn  = map[string]bool{"home": true, "hp": true, "chat-home": true, "rt": true, "work": true, "work-shared": true} // rwX, the run's own
	devenvLogs = map[string]bool{"logs": true, "chat-logs": true}                                                            // its exit file and output
	devenvRead = map[string]bool{"bin": true, "guard": true, "stage": true}                                                  // read-only in a run
)

// devenvConnectors is the kind of a program that runs as a connector (server/src/devenv/srt/stdio.ts): devenv/connectors/
// <integrationId>/home is the program's HOME (rwX, its own: the npx and uv caches and its login state stay between
// starts), devenv/connectors/<integrationId>/run holds its output and exit files (run-wrap writes them; the sandbox does
// not see the folder). Nothing else under a connector's folder, and never the kind or a connector's folder whole.
const devenvConnectors = "connectors"

// devenvToolRuns is the kind of a team CLI tool's run (server/src/devenv/team-cli/run.ts toolRunPaths): devenv/tr/<runId>/
// home and work are the tool's (rwX, named in srt's settings), devenv/tr/<runId>/h is srt-tool.mjs's and run-wrap's host
// side (the policy, the request log, the one-shot handoff socket, the output and exit files). h is never in a sandbox:
// srt's settings name it only in denyRead, and a settings path that names it gives nothing; only the run whose id it
// carries gets it, from its arguments file (the exit file's folder). The folder of the run itself is never given whole.
const devenvToolRuns = "tr"

// devenvTeamTools is where the team CLI tools are installed (server/src/devenv/team-cli/install.ts teamToolPaths):
// devenv/team-tools/<id>/<version> is the server account's and a run only reads it; devenv/team-tools/.staging/<name> is
// one install run's staging folder (rwX while it runs; the server copies what it checked out of it).
const devenvTeamTools = "team-tools"

// toolRunPart: the part of devenv/tr/<runId>/<part>... ("home", "work" or "h"), or "" for anything else. segs start with
// "devenv".
func toolRunPart(segs []string) string {
	if len(segs) < 4 || segs[1] != devenvToolRuns || !validRunID(segs[2]) {
		return ""
	}
	switch segs[3] {
	case "home", "work", "h":
		return segs[3]
	}
	return ""
}

// stagingPart: segs is devenv/team-tools/.staging/<name>... (an install run's staging folder or below it)
func stagingPart(segs []string) bool {
	return len(segs) >= 4 && segs[1] == devenvTeamTools && segs[2] == ".staging" && safeID(segs[3])
}

// hostFolder: the segments of devenv/tr/<runID>/h when `dir` (the exit file's folder) is exactly that folder of this run
func hostFolder(base, runID, dir string) ([]string, bool) {
	segs, err := splitUnder(base, dir)
	if err != nil || len(segs) != 4 || segs[0] != "devenv" || segs[2] != runID || toolRunPart(segs) != "h" {
		return nil, false
	}
	return segs, true
}

// runOwnDevenv: segs (from <base>) is inside one of a run's own devenv folders (a home, hp, chat-home, rt, work, work-shared,
// a connector's home, a tool run's home or work): never under team/, never logs, bin or the run files. A file there with
// more than one name that the run made stays the run account's after its done pass (stripLinked).
func runOwnDevenv(segs []string) bool {
	if len(segs) < 3 || segs[0] != "devenv" {
		return false
	}
	if p := toolRunPart(segs); p == "home" || p == "work" {
		return len(segs) > 4
	}
	return devenvOwn[segs[1]] || connectorPart(segs) == "home"
}

// connectorPart: the part of devenv/connectors/<id>/<part>... a run gets ("home" or "run"), or "" for anything else.
// segs start with "devenv".
func connectorPart(segs []string) string {
	if len(segs) < 4 || segs[1] != devenvConnectors || !safeID(segs[2]) {
		return ""
	}
	if segs[3] == "home" || segs[3] == "run" {
		return segs[3]
	}
	return ""
}

// devenvTop: the folder of devenv/ that one run owns and that closes after it (closeAfter, liveOthers): devenv/<kind>/
// <name>, or a connector's devenv/connectors/<id>/home or run. segs start with "devenv" and have at least 3 parts.
func devenvTop(segs []string) []string {
	if connectorPart(segs) != "" || stagingPart(segs) {
		return segs[:4]
	}
	return segs[:3]
}

// closesAfter: a granted devenv path whose top (devenvTop) closes after its run: a run's own kinds, a connector's home
// and run folder, a tool run's folder, an install's staging folder. Never bin, logs or an installed tool (read-only and
// shared by every run).
func closesAfter(segs []string) bool {
	if len(segs) < 3 || segs[0] != "devenv" {
		return false
	}
	return devenvOwn[segs[1]] || connectorPart(segs) != "" || toolRunPart(segs) != "" || stagingPart(segs)
}

// safeID: an id that the server makes a folder name of (server/src/devenv/srt/config.ts SAFE_ID_RE)
func safeID(s string) bool {
	if len(s) < 1 || len(s) > 64 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

// rule: what one folder or file under <base> gets. recurse: the same for every entry below. dflt: folders also get
// the default ACL. ok false: the policy gives the run account nothing here (the walk does not enter it).
type rule struct {
	ok      bool
	run     aclPerm
	recurse bool
	dflt    bool
	deny    bool // team/.system: an explicit entry with no permission (wins over every other class)
	// own: the folder becomes the run account's for the run (devenv/rt/<runId> of a helper run: mycel-sandbox's socket
	// folder must be its own and writable by nobody else); the server keeps r-x on it and rwx on what is made in it
	own bool
	// keep: add to the run account's entry, never take from it (a folder above a granted path: another grant of the
	// same pass may have given it more, e.g. the folder of the exit file above the output file)
	keep bool
	// dfltRWX: the default ACL gives the run account rwx although the folder's own entry is r-x (a group's, project's
	// or person's folder: what is made in it is the run's to write, the folder's own names are not; security review H2)
	dfltRWX bool
}

// isSkillPath: team/skills or team/<area>/<name>/skills, or below them. Any letter case: the server takes a skill root
// by its name folded (shared/src/skill-roots.ts), so "Skills" is one too.
func isSkillPath(segs []string) bool {
	if len(segs) >= 1 && strings.EqualFold(segs[0], "skills") {
		return true
	}
	return len(segs) >= 3 && areaTops[segs[0]] && strings.EqualFold(segs[2], "skills")
}

// isAreaFolder: team/<area>/<name> (a person's, a project's or a group's folder), segs relative to the team folder.
// Its skills/ is a name in it: only write on this folder renames, removes or makes it.
func isAreaFolder(segs []string) bool { return len(segs) == 2 && areaTops[segs[0]] }

// teamRule: the rule of team/<segs...> (segs relative to the team folder; empty = the team folder itself).
func teamRule(segs []string) rule {
	switch {
	case len(segs) == 0:
		return rule{ok: true, run: permRX, dflt: true}
	case segs[0] == ".system":
		return rule{ok: true, deny: true}
	case len(segs) == 1 && areaTops[segs[0]]:
		// the area's own entry r-x; the walk goes on below it, where each folder gets its own rule
		return rule{ok: true, run: permRX, dflt: true, recurse: true}
	case isAreaFolder(segs):
		// a person's, project's or group's folder: its own names (its skills/ among them) are not the run account's to
		// change; what is in it is. A run that may write the folder itself (srt's allowWrite names it) gets write on
		// it for that run only (pathGrant; the done pass takes it back): an escaped run cannot swap another folder's
		// skills/ for one of its own (security review H2)
		return rule{ok: true, run: permRX, dflt: true, dfltRWX: true, recurse: true}
	case isSkillPath(segs):
		// skills (the team's, a group's, a project's, a person's) steer every member's AI: a run never writes them (srt
		// does not either), so a run that escapes srt cannot plant one (security review H1)
		return rule{ok: true, run: permRX, recurse: true, dflt: true}
	}
	return rule{ok: true, run: permRWX, recurse: true, dflt: true}
}

// splitUnder: the clean segments of abs below base, or an error (not absolute, not clean, not inside, "." or "..").
func splitUnder(base, abs string) ([]string, error) {
	if !filepath.IsAbs(abs) || filepath.Clean(abs) != abs {
		return nil, fmt.Errorf("not a clean absolute path: %q", abs)
	}
	if !strings.HasPrefix(abs, base+"/") {
		return nil, fmt.Errorf("not inside %s: %q", base, abs)
	}
	segs := strings.Split(strings.TrimPrefix(abs, base+"/"), "/")
	for _, s := range segs {
		if s == "" || s == "." || s == ".." || len(s) > 255 || strings.ContainsRune(s, 0) {
			return nil, fmt.Errorf("bad path %q", abs)
		}
	}
	return segs, nil
}

// grant: one path a run's pass works on, relative to <base>, and how.
type grant struct {
	segs []string
	// the rule for the path itself and (recurse) below; ancestors get traverse rules from ancestorRule
	r rule
	// file: the path is one file (an output file, the settings file); its folder is not changed
	file bool
}

// pathGrant classifies one path of a run's settings or arguments. write: it is in allowWrite (else allowRead). Paths
// outside team/ and devenv/ (system folders the run reads), and places the policy keeps from the run, give nothing.
func pathGrant(base, abs string, write bool) (grant, bool) {
	segs, err := splitUnder(base, abs)
	if err != nil {
		return grant{}, false
	}
	switch segs[0] {
	case "team":
		if len(segs) > 1 && segs[1] == ".system" {
			return grant{}, false
		}
		r := teamRule(segs[1:])
		if isAreaFolder(segs[1:]) {
			if write {
				// the run's own project or person's folder: write on the folder itself while the run lives
				r.run = permRWX
			} else {
				// read: never takes away the write another grant of the same pass gave
				r.keep = true
			}
		}
		return grant{segs: segs, r: r}, true
	case "devenv":
		// a kind's own folder is never given whole (another person's home, logs or work); bin is the server's
		// programs, the same for every run, read-only
		if len(segs) == 2 && segs[1] == "bin" && !write {
			return grant{segs: segs, r: rule{ok: true, run: permRX, recurse: true}}, true
		}
		if len(segs) < 3 {
			return grant{}, false
		}
		k := segs[1]
		if k == devenvToolRuns {
			// a tool's home and work; never its host folder h (hostFolder: from the arguments file only)
			switch toolRunPart(segs) {
			case "home", "work":
				return grant{segs: segs, r: rule{ok: true, run: permRWX, recurse: true, dflt: true}}, true
			}
			return grant{}, false
		}
		if k == devenvTeamTools {
			if stagingPart(segs) {
				if write {
					return grant{segs: segs, r: rule{ok: true, run: permRWX, recurse: true, dflt: true}}, true
				}
				// read (the smoke run of a staged tool): r-x, never taking the write the same pass gave (an install run
				// names its staging folder in allowRead and allowWrite)
				return grant{segs: segs, r: rule{ok: true, run: permRX, recurse: true, keep: true}}, true
			}
			// an installed tool's version folder (or below): read only, never written by a run
			if len(segs) >= 4 && safeID(segs[2]) && !write {
				return grant{segs: segs, r: rule{ok: true, run: permRX, recurse: true}}, true
			}
			return grant{}, false
		}
		if k == devenvConnectors {
			switch connectorPart(segs) {
			case "home":
				return grant{segs: segs, r: rule{ok: true, run: permRWX, recurse: true, dflt: true}}, true
			case "run":
				// the output and exit files: written by run-wrap, never read in the sandbox (srt's settings do not name it)
				if write {
					return grant{segs: segs, r: rule{ok: true, run: permRWX, recurse: true, dflt: true}}, true
				}
			}
			return grant{}, false
		}
		switch {
		case devenvOwn[k]:
			return grant{segs: segs, r: rule{ok: true, run: permRWX, recurse: true, dflt: true}}, true
		case devenvLogs[k] && write:
			return grant{segs: segs, r: rule{ok: true, run: permRWX, recurse: true, dflt: true}}, true
		case devenvLogs[k] || devenvRead[k]:
			return grant{segs: segs, r: rule{ok: true, run: permRX, recurse: true}}, true
		}
	}
	return grant{}, false
}

// ancestorRule: what a folder above a granted path gets, so the run can pass through it. In team/ the folder's own
// rule (a team folder is the run account's at the uid level); in devenv/ search only.
func ancestorRule(segs []string) rule {
	if segs[0] == "team" {
		r := teamRule(segs[1:])
		r.recurse = false
		// a person's, project's or group's folder above a granted path: never takes away the write a grant of the
		// folder itself gave in the same pass (security review H2)
		r.keep = isAreaFolder(segs[1:])
		return r
	}
	// r-x, not only --x: bubblewrap 0.12 (Debian 13) opens every folder above a mount point it binds, so a folder the
	// run account can only pass through stops srt ("Can't mkdir parents"); the run then lists names there, never more
	if len(segs) == 2 && segs[0] == "devenv" && segs[1] == "run" {
		// the settings and arguments files of every run: no bind goes below it, so the run account only passes through
		return rule{ok: true, run: permX, keep: true}
	}
	return rule{ok: true, run: permRX, keep: true}
}

// ---------------- the files the server wrote for one run ----------------

// runSettings: the parts of srt's settings file (server/src/devenv/srt/config.ts srtSettings) the pass reads
type runSettings struct {
	Filesystem struct {
		AllowRead  []string `json:"allowRead"`
		AllowWrite []string `json:"allowWrite"`
	} `json:"filesystem"`
}

func parseRunSettings(b []byte) (*runSettings, error) {
	var s runSettings
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, fmt.Errorf("settings: %v", err)
	}
	return &s, nil
}

// runArgs: the arguments file of run-wrap --unit (server/src/devenv/srt/config.ts unitArgs), NUL-separated:
// trina-run-1, folder, stdout file, stderr file, exit file, N, N environment entries, argv...
type runArgs struct {
	cwd, stdout, stderr, exit string
}

func parseRunArgs(b []byte) (*runArgs, error) {
	f := strings.Split(strings.TrimSuffix(string(b), "\x00"), "\x00")
	if len(f) < 7 || f[0] != "trina-run-1" {
		return nil, errors.New("not a run's arguments file")
	}
	return &runArgs{cwd: f[1], stdout: f[2], stderr: f[3], exit: f[4]}, nil
}

// runGrants: every path one run's pass works on. The output files and the exit file's folder come from the arguments
// file, the folders from the settings file (absent for a helper run: a preview forwarder, which has only its own
// folder in devenv/rt).
func runGrants(base, runID string, s *runSettings, a *runArgs) []grant {
	var out []grant
	if s != nil {
		for _, p := range s.Filesystem.AllowWrite {
			if g, ok := pathGrant(base, p, true); ok {
				out = append(out, g)
			}
		}
		for _, p := range s.Filesystem.AllowRead {
			if g, ok := pathGrant(base, p, false); ok {
				out = append(out, g)
			}
		}
	}
	if a != nil {
		// the exit file's folder: run-wrap writes <exit>.tmp there and renames it (a folder of devenv/logs, chat-logs
		// or rt only)
		// a tool run's host folder (devenv/tr/<runID>/h): srt-tool.mjs's policy, log and handoff socket, run-wrap's output
		// and exit files; outside the sandbox, so only this run's own, named by its arguments file
		if segs, ok := hostFolder(base, runID, filepath.Dir(a.exit)); ok {
			out = append(out, grant{segs: segs, r: rule{ok: true, run: permRWX, recurse: true, dflt: true}})
			for _, f := range []string{a.stdout, a.stderr} {
				if fs, err := splitUnder(base, f); err == nil && len(fs) == 5 && joinSegs(fs[:4]) == joinSegs(segs) {
					out = append(out, grant{segs: fs, r: rule{ok: true, run: permRW}, file: true})
				}
			}
			return out
		}
		if g, ok := pathGrant(base, filepath.Dir(a.exit), true); ok && g.segs[0] == "devenv" {
			if len(g.segs) == 3 && g.segs[1] == "rt" && g.segs[2] == runID {
				g.r.own = true
			}
			out = append(out, g)
		}
		for _, f := range []string{a.stdout, a.stderr} {
			if segs, err := splitUnder(base, f); err == nil && len(segs) >= 4 && segs[0] == "devenv" && (devenvLogs[segs[1]] || segs[1] == "rt" || (len(segs) == 5 && connectorPart(segs) == "run")) {
				out = append(out, grant{segs: segs, r: rule{ok: true, run: permRW}, file: true})
			}
		}
	}
	return out
}

// writtenAreaFolders: the team folders of a person, project or group that srt lets the run write by name (its
// allowWrite names exactly team/<area>/<name>): the run pass gives write on them, the done pass takes it back.
func writtenAreaFolders(base string, s *runSettings) [][]string {
	if s == nil {
		return nil
	}
	var out [][]string
	for _, p := range s.Filesystem.AllowWrite {
		if segs, err := splitUnder(base, p); err == nil && len(segs) == 3 && segs[0] == "team" && isAreaFolder(segs[1:]) {
			out = append(out, segs)
		}
	}
	return out
}

// writableRoots: the folders a run's done pass gives back (what it could write: allowWrite, the exit file's folder)
func writableRoots(base, runID string, s *runSettings, a *runArgs) [][]string {
	var out [][]string
	add := func(p string) {
		if g, ok := pathGrant(base, p, true); ok {
			out = append(out, g.segs)
		}
	}
	if s != nil {
		for _, p := range s.Filesystem.AllowWrite {
			add(p)
		}
	}
	if a != nil {
		if segs, ok := hostFolder(base, runID, filepath.Dir(a.exit)); ok {
			out = append(out, segs)
		} else {
			add(filepath.Dir(a.exit))
		}
	}
	return out
}

// runIDRe: a run's id as the polkit rule and the template allow (server/src/devenv/srt/config.ts RUN_ID_RE)
func joinSegs(s []string) string { return strings.Join(s, "/") }

func validRunID(id string) bool {
	if len(id) != 16 {
		return false
	}
	for _, c := range id {
		if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9') {
			return false
		}
	}
	return true
}
