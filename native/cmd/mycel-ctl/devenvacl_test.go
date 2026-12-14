package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestACLBytesRoundTrip(t *testing.T) {
	es := []aclEntry{{aclOther, 0, aclUndefinedID}, {aclUser, 6, 982}, {aclUserObj, 6, aclUndefinedID}, {aclMask, 6, aclUndefinedID}, {aclGroupObj, 0, aclUndefinedID}}
	b := encodeACL(es)
	got, err := decodeACL(b)
	if err != nil {
		t.Fatal(err)
	}
	// the kernel's order: owner, named users, group, mask, other
	want := []uint16{aclUserObj, aclUser, aclGroupObj, aclMask, aclOther}
	for i, e := range got {
		if e.tag != want[i] {
			t.Fatalf("entry %d is tag %#x, want %#x", i, e.tag, want[i])
		}
	}
	if _, err := decodeACL([]byte{1, 0, 0, 0}); err == nil {
		t.Fatal("version 1 accepted")
	}
	if _, err := decodeACL(b[:7]); err == nil {
		t.Fatal("a cut ACL accepted")
	}
}

func TestAccessACLMaskLetsTheRunThrough(t *testing.T) {
	// a file the server made 0600 under a default ACL: the mask is --- and cuts the run's entry (review finding 2)
	cur := []aclEntry{{aclUserObj, 6, aclUndefinedID}, {aclUser, 6, 982}, {aclGroupObj, 0, aclUndefinedID}, {aclMask, 0, aclUndefinedID}, {aclOther, 0, aclUndefinedID}}
	got := accessACL(cur, 0o600, map[uint32]uint16{982: permRWX.bits(false, 0o600)})
	var mask, run uint16 = 99, 99
	for _, e := range got {
		switch {
		case e.tag == aclMask:
			mask = e.perm
		case e.tag == aclUser && e.id == 982:
			run = e.perm
		case e.tag == aclGroupObj && e.perm != 0:
			t.Fatal("the group gets something")
		case e.tag == aclOther && e.perm != 0:
			t.Fatal("others get something")
		}
	}
	if run != 6 || mask != 6 {
		t.Fatalf("run %o mask %o, want rw- and rw- (no x on a file without one)", run, mask)
	}
	// an executable file and a folder keep x; another named entry (an administrator's) stays
	cur = append(cur, aclEntry{aclUser, 4, 1500})
	got = accessACL(cur, 0o700, map[uint32]uint16{982: permRWX.bits(true, 0o700)})
	found := false
	for _, e := range got {
		if e.tag == aclUser && e.id == 1500 && e.perm == 4 {
			found = true
		}
		if e.tag == aclUser && e.id == 982 && e.perm != 7 {
			t.Fatalf("folder: run gets %o", e.perm)
		}
	}
	if !found {
		t.Fatal("an administrator's own entry was dropped")
	}
	// no ACL yet: the group class comes from the mode
	got = accessACL(nil, 0o640, map[uint32]uint16{982: 4})
	if !sameACL(got, []aclEntry{{aclUserObj, 6, aclUndefinedID}, {aclUser, 4, 982}, {aclGroupObj, 4, aclUndefinedID}, {aclMask, 4, aclUndefinedID}, {aclOther, 0, aclUndefinedID}}) {
		t.Fatalf("from mode: %+v", got)
	}
	// the deny entry of team/.system: an explicit entry with no permission
	got = accessACL(nil, 0o700, map[uint32]uint16{982: 0})
	for _, e := range got {
		if e.tag == aclUser && e.id == 982 && e.perm != 0 {
			t.Fatal(".system: the run account gets something")
		}
	}
}

func TestDefaultACL(t *testing.T) {
	d := defaultACL(map[uint32]uint16{982: 7, 980: 7})
	if !sameACL(d, []aclEntry{{aclUserObj, 7, aclUndefinedID}, {aclUser, 7, 980}, {aclUser, 7, 982}, {aclGroupObj, 0, aclUndefinedID}, {aclMask, 7, aclUndefinedID}, {aclOther, 0, aclUndefinedID}}) {
		t.Fatalf("%+v", d)
	}
}

func TestTeamRule(t *testing.T) {
	for _, c := range []struct {
		segs []string
		w    bool
		rec  bool
		deny bool
	}{
		{nil, false, false, false},                               // team/: read and search only (finding 4)
		{[]string{".system"}, false, false, true},                // history and trash: refused
		{[]string{".system", "trash"}, false, false, true},       // and below
		{[]string{"users"}, false, true, false},                  // an area's own entry: not writable
		{[]string{"projects"}, false, true, false},               //
		{[]string{"groups"}, false, true, false},                 //
		{[]string{"shared"}, true, true, false},                  // shared files sit right in shared/
		{[]string{"users", "alice"}, false, true, false},         // her folder itself: its names (skills/) not the run's (review H2)
		{[]string{"groups", "dev"}, false, true, false},          //
		{[]string{"users", "alice", "notes"}, true, true, false}, // what is in it: the run writes there
		{[]string{"projects", "one", "src"}, true, true, false},  //
		{[]string{"skills"}, false, true, false},                 // skills steer every member's AI: read only (review H1)
		{[]string{"skills", "x", "SKILL.md"}, false, true, false},
		{[]string{"users", "alice", "skills", "a"}, false, true, false},
		{[]string{"groups", "dev", "skills"}, false, true, false},
		{[]string{"projects", "one", "skills", "s", "f"}, false, true, false},
		{[]string{"projects", "skills"}, false, true, false}, // a project called skills is a project folder
		{[]string{"projects", "skills", "x"}, true, true, false},
		{[]string{"groups", "dev", "Skills", "x"}, false, true, false}, // any letter case: the server folds the name
		{[]string{"Skills", "x"}, false, true, false},
	} {
		r := teamRule(c.segs)
		if r.run.w != c.w || r.recurse != c.rec || r.deny != c.deny || !r.ok {
			t.Errorf("%v: %+v", c.segs, r)
		}
	}
	// a person's, project's or group's folder: what is made in it is the run's to write
	if r := teamRule([]string{"projects", "one"}); !r.dfltRWX || !r.dflt {
		t.Errorf("area folder default: %+v", r)
	}
	if r := teamRule([]string{"projects", "one", "skills"}); r.dfltRWX {
		t.Errorf("skills default: %+v", r)
	}
}

func TestWrittenAreaFolders(t *testing.T) {
	b := "/var/lib/mycel"
	s, _ := parseRunSettings([]byte(`{"filesystem":{"allowWrite":["/var/lib/mycel/team/projects/one","/var/lib/mycel/team/users/alice/sub","/var/lib/mycel/team/shared","/var/lib/mycel/devenv/home/alice","/var/lib/mycel/team/groups/dev"],"allowRead":["/var/lib/mycel/team/groups/sales"]}}`))
	var got []string
	for _, segs := range writtenAreaFolders(b, s) {
		got = append(got, joinSegs(segs))
	}
	if strings.Join(got, " ") != "team/projects/one team/groups/dev" {
		t.Fatalf("got %v", got)
	}
	if writtenAreaFolders(b, nil) != nil {
		t.Fatal("no settings")
	}
}

func TestPathGrant(t *testing.T) {
	b := "/var/lib/mycel"
	ok := func(p string, write bool) grant {
		t.Helper()
		g, yes := pathGrant(b, p, write)
		if !yes {
			t.Fatalf("%s: no grant", p)
		}
		return g
	}
	no := func(p string, write bool) {
		t.Helper()
		if g, yes := pathGrant(b, p, write); yes {
			t.Fatalf("%s: granted %+v", p, g)
		}
	}
	if g := ok(b+"/team/projects/one", true); !g.r.run.w || !g.r.recurse {
		t.Fatal("a project folder is not writable")
	}
	// read: never takes away the write a grant of the same folder gave
	if g := ok(b+"/team/projects/one", false); g.r.run.w || !g.r.keep {
		t.Fatalf("a project folder to read: %+v", g.r)
	}
	if g := ok(b+"/team/projects/one/src", false); !g.r.run.w || g.r.keep {
		t.Fatalf("below it: %+v", g.r)
	}
	if g := ok(b+"/devenv/home/alice", true); !g.r.run.w || !g.r.dflt {
		t.Fatal("a home is not writable")
	}
	if g := ok(b+"/devenv/logs/alice", false); g.r.run.w {
		t.Fatal("logs to read are writable")
	}
	if g := ok(b+"/devenv/bin", false); g.r.run.w || !g.r.run.r {
		t.Fatal("bin")
	}
	// never: the server's folders, .system, devenv/run and copied-in, the kinds themselves, paths that climb or are not
	// clean, paths outside the base
	for _, p := range []string{b + "/data", b + "/data/app.db", b + "/secrets/master.key", b + "/config", b + "/agent/codex-auth", b + "/root",
		b + "/team/.system", b + "/team/.system/history", b + "/devenv/run/x.json", b + "/devenv/copied-in/c", b + "/devenv/home", b + "/devenv",
		b + "/team/../data", b + "/team/./x", b + "/team//x", b, "/var/lib/mycel2/team", "/etc", "relative/team", b + "/run/tools"} {
		no(p, true)
	}
}

func TestRunGrantsFromTheServersFiles(t *testing.T) {
	b := "/var/lib/mycel"
	s, err := parseRunSettings([]byte(`{"network":{},"filesystem":{"denyRead":["/var/lib/mycel"],"allowRead":["/usr","/var/lib/mycel/team/shared","/var/lib/mycel/devenv/logs/alice","/var/lib/mycel/data"],"allowWrite":["/var/lib/mycel/team/projects/one","/var/lib/mycel/devenv/hp/alice/x","/var/lib/mycel/secrets"]}}`))
	if err != nil {
		t.Fatal(err)
	}
	args := strings.Join([]string{"trina-run-1", b + "/team/projects/one", b + "/devenv/logs/alice/cmd-a.out", b + "/devenv/logs/alice/cmd-a.err", b + "/devenv/logs/alice/aaaaaaaaaaaaaaaa.exit", "0", "/bin/true"}, "\x00") + "\x00"
	a, err := parseRunArgs([]byte(args))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, g := range runGrants(b, "aaaaaaaaaaaaaaaa", s, a) {
		got = append(got, joinSegs(g.segs))
	}
	want := "team/projects/one devenv/hp/alice/x team/shared devenv/logs/alice devenv/logs/alice devenv/logs/alice/cmd-a.out devenv/logs/alice/cmd-a.err"
	if strings.Join(got, " ") != want {
		t.Fatalf("got  %s\nwant %s", strings.Join(got, " "), want)
	}
	var roots []string
	for _, r := range writableRoots(b, "aaaaaaaaaaaaaaaa", s, a) {
		roots = append(roots, joinSegs(r))
	}
	if strings.Join(roots, " ") != "team/projects/one devenv/hp/alice/x devenv/logs/alice" {
		t.Fatalf("writable: %v", roots)
	}
	// a helper run (a preview forwarder): its own folder in devenv/rt becomes the run's for the run
	ha := strings.Join([]string{"trina-run-1", "/", b + "/devenv/rt/bbbbbbbbbbbbbbbb/out", b + "/devenv/rt/bbbbbbbbbbbbbbbb/out", b + "/devenv/rt/bbbbbbbbbbbbbbbb/exit", "0", "/x"}, "\x00")
	a2, _ := parseRunArgs([]byte(ha))
	gs := runGrants(b, "bbbbbbbbbbbbbbbb", nil, a2)
	if len(gs) == 0 || !gs[0].r.own {
		t.Fatalf("helper folder: %+v", gs)
	}
	// another run's folder in rt is never handed over
	if gs := runGrants(b, "cccccccccccccccc", nil, a2); len(gs) == 0 || gs[0].r.own {
		t.Fatalf("another run's folder: %+v", gs)
	}
	if _, err := parseRunArgs([]byte("x\x00y")); err == nil {
		t.Fatal("bad arguments accepted")
	}
}

func TestAncestorRule(t *testing.T) {
	// a folder above a granted devenv path only adds search: the exit file's folder, granted rwx by one grant, keeps it
	// when the output file's grant passes through it (found in the VM test: run-wrap could not write the exit file)
	if r := ancestorRule([]string{"devenv", "logs", "alice"}); !r.keep || r.run.w || !r.run.r {
		t.Fatalf("%+v", r)
	}
	if r := ancestorRule([]string{"devenv", "run"}); !r.keep || r.run.r {
		t.Fatalf("devenv/run lists: %+v", r)
	}
	if r := ancestorRule([]string{"team", "projects"}); r.keep || r.recurse {
		t.Fatalf("%+v", r)
	}
	// a project's folder above a granted folder: keeps the write a grant of the folder itself gave (review H2)
	if r := ancestorRule([]string{"team", "projects", "one"}); !r.keep || r.recurse || r.run.w {
		t.Fatalf("%+v", r)
	}
}

func TestValidRunID(t *testing.T) {
	for _, id := range []string{"abcdefghij012345", "0000000000000000"} {
		if !validRunID(id) {
			t.Fatal(id)
		}
	}
	for _, id := range []string{"", "abc", "ABCDEFGHIJ012345", "abcdefghij01234/", "../../../../etc/x"} {
		if validRunID(id) {
			t.Fatal(id)
		}
	}
}

func TestRunTemplateUID(t *testing.T) {
	if os.Geteuid() != 0 {
		saved := rootUID
		rootUID = os.Geteuid()
		defer func() { rootUID = saved }()
	}
	d := t.TempDir()
	f := filepath.Join(d, "trina-dev@.service")
	c := &FirewallConf{ID: "mycel", EngineUID: 981, ServerUID: 980}
	write := func(s string) {
		if err := os.WriteFile(f, []byte(s), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("# install=mycel\n# run-uid=982\n[Service]\nUser=axrun\n")
	if got := runTemplateUID(f, c); got != 982 {
		t.Fatalf("got %d", got)
	}
	for _, s := range []string{
		"# install=other\n# run-uid=982\n",   // another install's template
		"# install=mycel\n# run-uid=0\n",     // runs are the server account
		"# install=mycel\n# run-uid=980\n",   // the server's own uid
		"# install=mycel\n# run-uid=981\n",   // the engine's
		"# install=mycel\n# run-uid=abc\n",   //
		"# install=mycel\n",                  // an older template
		"# install=mycel\n# run-uid=70000\n", //
	} {
		write(s)
		if got := runTemplateUID(f, c); got != 0 {
			t.Fatalf("%q: got %d", s, got)
		}
	}
	if got := runTemplateUID(filepath.Join(d, "none"), c); got != 0 {
		t.Fatal("no template")
	}
}

func TestRulesTextRunAccount(t *testing.T) {
	c := &FirewallConf{Format: 1, ID: "mycel", EngineUID: 990, ServerUID: 989, ProxyPort: 47821, ServerPort: 47820, Deployment: "self", RunUID: 982}
	txt := rulesText(c, nil)
	if !strings.Contains(txt, "meta skuid 982 jump server_out\n") || strings.Contains(txt, "skuid 982 jump engine_out") {
		t.Fatalf("%s", txt)
	}
	c.RunUID = 0
	if strings.Contains(rulesText(c, nil), "982") {
		t.Fatal("no run account, still a line")
	}
}

// A program that runs as a connector (server/src/devenv/srt/stdio.ts): its home is its own, its run folder takes the
// output and exit files, and nothing else under devenv/connectors is ever handed to a run.
func TestConnectorKind(t *testing.T) {
	b := "/var/lib/mycel"
	const id = "0193f1a2-7c4d-7e00-8000-00000000c0de"
	if g, ok := pathGrant(b, b+"/devenv/connectors/"+id+"/home", true); !ok || !g.r.run.w || !g.r.recurse || !g.r.dflt {
		t.Fatalf("a connector's home: %+v %v", g, ok)
	}
	if g, ok := pathGrant(b, b+"/devenv/connectors/"+id+"/home/.npm", false); !ok || !g.r.run.w {
		t.Fatalf("inside a connector's home: %+v %v", g, ok)
	}
	if g, ok := pathGrant(b, b+"/devenv/connectors/"+id+"/run", true); !ok || !g.r.run.w {
		t.Fatalf("a connector's run folder: %+v %v", g, ok)
	}
	for _, p := range []string{b + "/devenv/connectors", b + "/devenv/connectors/" + id, b + "/devenv/connectors/" + id + "/other",
		b + "/devenv/connectors/a.b/home", b + "/devenv/connectors/" + strings.Repeat("x", 65) + "/home"} {
		if g, ok := pathGrant(b, p, true); ok {
			t.Fatalf("%s: granted %+v", p, g)
		}
	}
	// the run folder is never given to read: the sandbox does not see it
	if g, ok := pathGrant(b, b+"/devenv/connectors/"+id+"/run", false); ok {
		t.Fatalf("a connector's run folder to read: %+v", g)
	}
	// the server's files of a connector run: settings name the home and the run's short TMPDIR, the arguments file the
	// output files and the exit file in the connector's run folder
	run := "cccccccccccccccc"
	s, err := parseRunSettings([]byte(`{"filesystem":{"allowRead":["/usr","` + b + `/devenv/connectors/` + id + `/home","` + b + `/devenv/rt/` + run + `"],"allowWrite":["` + b + `/devenv/connectors/` + id + `/home","` + b + `/devenv/rt/` + run + `"]}}`))
	if err != nil {
		t.Fatal(err)
	}
	dir := b + "/devenv/connectors/" + id + "/run/"
	a, err := parseRunArgs([]byte(strings.Join([]string{"trina-run-1", "/", dir + run + ".out", dir + run + ".err", dir + run + ".exit", "0", "/bin/true"}, "\x00") + "\x00"))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, g := range runGrants(b, run, s, a) {
		got = append(got, joinSegs(g.segs))
	}
	want := "devenv/connectors/" + id + "/home devenv/rt/" + run + " devenv/connectors/" + id + "/home devenv/rt/" + run + " devenv/connectors/" + id + "/run devenv/connectors/" + id + "/run/" + run + ".out devenv/connectors/" + id + "/run/" + run + ".err"
	if strings.Join(got, " ") != want {
		t.Fatalf("got  %s\nwant %s", strings.Join(got, " "), want)
	}
	var roots []string
	for _, r := range writableRoots(b, run, s, a) {
		roots = append(roots, joinSegs(r))
	}
	if strings.Join(roots, " ") != "devenv/connectors/"+id+"/home devenv/rt/"+run+" devenv/connectors/"+id+"/run" {
		t.Fatalf("writable (given back after the run): %v", roots)
	}
	// what closes after the run: the connector's own home and run folder, not every connector's folder
	if top := joinSegs(devenvTop([]string{"devenv", "connectors", id, "home", ".npm"})); top != "devenv/connectors/"+id+"/home" {
		t.Fatalf("top: %s", top)
	}
	if top := joinSegs(devenvTop([]string{"devenv", "home", "alice", "x"})); top != "devenv/home/alice" {
		t.Fatalf("top: %s", top)
	}
}

// A file with more than one name that the run made stays the run account's only in the run's own devenv folders, never
// under team/ (a name there can be moved into a private folder or skills/ later: security review of #1187).
func TestRunOwnDevenv(t *testing.T) {
	for p, want := range map[string]bool{
		"devenv/home/alice/.local/share/uv/tools/h/m.py": true,
		"devenv/work/chat1/out.txt":                      true,
		"devenv/hp/x/f":                                  true,
		"devenv/connectors/conn-1/home/.cache/f":         true,
		"devenv/connectors/conn-1/run/out":               false,
		"devenv/logs/alice/x.log":                        false,
		"devenv/bin/git":                                 false,
		"devenv/run/x.json":                              false,
		"devenv/home":                                    false,
		"team/projects/p/report.xlsx":                    false,
		"team/users/alice/skills/s/SKILL.md":             false,
		"team/shared/x":                                  false,
	} {
		if got := runOwnDevenv(strings.Split(p, "/")); got != want {
			t.Errorf("%s: %v, want %v", p, got, want)
		}
	}
}

// A team CLI tool's run (server/src/devenv/team-cli/run.ts): its home and work are its own, its host folder h (the
// policy, the request log, the handoff socket, the output and exit files) is this run's only and only from its arguments
// file, never from srt's settings (h is never in a sandbox); installed tools are read-only; an install's staging folder
// is written by the install run and only read by the smoke run.
func TestToolRunKinds(t *testing.T) {
	b := "/var/lib/mycel"
	const run = "tttttttttttttttt"
	tr := b + "/devenv/tr/" + run
	for _, p := range []string{tr + "/home", tr + "/work", tr + "/work/x"} {
		for _, write := range []bool{true, false} {
			if g, ok := pathGrant(b, p, write); !ok || !g.r.run.w || !g.r.recurse || !g.r.dflt {
				t.Fatalf("%s (write %v): %+v %v", p, write, g, ok)
			}
		}
	}
	// never from settings: the host folder, the run's folder whole, another kind of name, a bad run id, devenv/tr whole
	for _, p := range []string{tr + "/h", tr + "/h/policy.json", tr, tr + "/other", b + "/devenv/tr", b + "/devenv/tr/BAD0000000000000/home", b + "/devenv/tr/short/home"} {
		for _, write := range []bool{true, false} {
			if g, ok := pathGrant(b, p, write); ok {
				t.Fatalf("%s (write %v): granted %+v", p, write, g)
			}
		}
	}
	// installed tools: read only; never written, never the kind or a tool's folder to write
	if g, ok := pathGrant(b, b+"/devenv/team-tools/gh/2.83.1", false); !ok || g.r.run.w || !g.r.run.r || !g.r.recurse || g.r.dflt {
		t.Fatalf("an installed tool: %+v %v", g, ok)
	}
	for _, p := range []string{b + "/devenv/team-tools/gh/2.83.1", b + "/devenv/team-tools/gh", b + "/devenv/team-tools", b + "/devenv/team-tools/.staging", b + "/devenv/team-tools/a.b/1"} {
		if g, ok := pathGrant(b, p, true); ok {
			t.Fatalf("%s to write: %+v", p, g)
		}
	}
	// staging: written by the install run, read (keeping nothing it did not have) by the smoke run
	st := b + "/devenv/team-tools/.staging/gh-" + run
	if g, ok := pathGrant(b, st, true); !ok || !g.r.run.w || !g.r.dflt {
		t.Fatalf("staging to write: %+v %v", g, ok)
	}
	if g, ok := pathGrant(b, st, false); !ok || g.r.run.w || !g.r.keep || !g.r.recurse {
		t.Fatalf("staging to read: %+v %v", g, ok)
	}
	// the run's files: settings name home, work, the TMPDIR and the installed version; the arguments file the output and
	// exit files in h
	s, err := parseRunSettings([]byte(`{"filesystem":{"denyRead":["` + b + `","` + tr + `/h"],"allowRead":["` + b + `/devenv/team-tools/gh/2.83.1","` + tr + `/home","` + tr + `/work","` + b + `/devenv/rt/` + run + `","/usr"],"allowWrite":["` + tr + `/home","` + tr + `/work","` + b + `/devenv/rt/` + run + `"]}}`))
	if err != nil {
		t.Fatal(err)
	}
	h := tr + "/h/"
	a, err := parseRunArgs([]byte(strings.Join([]string{"trina-run-1", tr + "/work", h + "out", h + "err", h + "exit", "0", "/bin/true"}, "\x00") + "\x00"))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, g := range runGrants(b, run, s, a) {
		got = append(got, joinSegs(g.segs))
	}
	tro := "devenv/tr/" + run
	want := tro + "/home " + tro + "/work devenv/rt/" + run + " devenv/team-tools/gh/2.83.1 " + tro + "/home " + tro + "/work devenv/rt/" + run + " " + tro + "/h " + tro + "/h/out " + tro + "/h/err"
	if strings.Join(got, " ") != want {
		t.Fatalf("got  %s\nwant %s", strings.Join(got, " "), want)
	}
	for _, g := range runGrants(b, run, s, a) {
		if joinSegs(g.segs) == tro+"/h" && (!g.r.run.w || !g.r.recurse || g.r.own) {
			t.Fatalf("h: %+v", g.r)
		}
	}
	var roots []string
	for _, r := range writableRoots(b, run, s, a) {
		roots = append(roots, joinSegs(r))
	}
	if strings.Join(roots, " ") != tro+"/home "+tro+"/work devenv/rt/"+run+" "+tro+"/h" {
		t.Fatalf("given back after the run: %v", roots)
	}
	// another run's h is never handed over, whatever its arguments file says
	if gs := runGrants(b, "uuuuuuuuuuuuuuuu", nil, a); len(gs) != 0 {
		t.Fatalf("another run's host folder: %+v", gs)
	}
	for _, r := range writableRoots(b, "uuuuuuuuuuuuuuuu", nil, a) {
		t.Fatalf("another run's host folder given back: %v", r)
	}
	// what closes after the run: the tool run's whole folder and the staging folder; never an installed tool
	for p, want := range map[string]string{tro + "/home/.config": tro, tro + "/h": tro, "devenv/team-tools/.staging/gh-" + run + "/stage/x": "devenv/team-tools/.staging/gh-" + run} {
		segs := strings.Split(p, "/")
		if !closesAfter(segs) || joinSegs(devenvTop(segs)) != want {
			t.Fatalf("%s: closes %v, top %s", p, closesAfter(segs), joinSegs(devenvTop(segs)))
		}
	}
	for _, p := range []string{"devenv/team-tools/gh/2.83.1", "devenv/bin/git", "devenv/logs/alice/x"} {
		if closesAfter(strings.Split(p, "/")) {
			t.Fatalf("%s closes after a run", p)
		}
	}
	for p, want := range map[string]bool{tro + "/home/.cache/f": true, tro + "/work/f": true, tro + "/h/log": false, tro + "/home": false, "devenv/team-tools/.staging/gh-x/stage/f": false} {
		if got := runOwnDevenv(strings.Split(p, "/")); got != want {
			t.Errorf("runOwnDevenv %s: %v, want %v", p, got, want)
		}
	}
}
