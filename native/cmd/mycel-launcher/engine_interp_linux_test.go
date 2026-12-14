package main

import (
	"bytes"
	"debug/elf"
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// testELF: the smallest ELF file elfInterpreter reads: a 64-bit header and, when interp is set, one PT_INTERP program
// header naming it (a dynamically linked program); without it, a static one.
func testELF(t *testing.T, interp string) []byte {
	t.Helper()
	var b bytes.Buffer
	h := elf.Header64{Type: uint16(elf.ET_EXEC), Machine: uint16(elf.EM_X86_64), Version: uint32(elf.EV_CURRENT), Ehsize: 64, Phentsize: 56, Shentsize: 64}
	copy(h.Ident[:], elf.ELFMAG)
	h.Ident[elf.EI_CLASS], h.Ident[elf.EI_DATA], h.Ident[elf.EI_VERSION] = byte(elf.ELFCLASS64), byte(elf.ELFDATA2LSB), byte(elf.EV_CURRENT)
	if interp != "" {
		h.Phoff, h.Phnum = 64, 1
	}
	if err := binary.Write(&b, binary.LittleEndian, h); err != nil {
		t.Fatal(err)
	}
	if interp != "" {
		s := append([]byte(interp), 0)
		p := elf.Prog64{Type: uint32(elf.PT_INTERP), Flags: uint32(elf.PF_R), Off: 64 + 56, Filesz: uint64(len(s)), Memsz: uint64(len(s)), Align: 1}
		if err := binary.Write(&b, binary.LittleEndian, p); err != nil {
			t.Fatal(err)
		}
		b.Write(s)
	}
	return b.Bytes()
}

// Release 0.52.0's install test: `mycel-ctl update` switched app/engines/claude/current from a static program (the fake
// engine) to the glibc Claude Code under the running launcher. The launcher had read the interpreter once at start
// ("" for the static one), so the turn's --exec-allow list missed ld.so and Landlock refused the new program
// ("sandbox_failed: exec .../claude: permission denied"). Every turn reads the interpreter of the program current
// names now; the engine folder and that interpreter are all it may execute, as at start.
func TestTurnReadsTheEngineInterpreterAfterAnEngineSwitch(t *testing.T) {
	base := t.TempDir()
	engines := filepath.Join(base, "app", "engines", "claude")
	ldso := filepath.Join(base, "lib", "ld-linux-test.so.2")
	if err := os.MkdirAll(filepath.Dir(ldso), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(ldso, []byte("ld.so"), 0o755); err != nil {
		t.Fatal(err)
	}
	put := func(sha, interp string) string {
		p := filepath.Join(engines, sha, "claude")
		if err := os.MkdirAll(filepath.Dir(p), 0o750); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, testELF(t, interp), 0o750); err != nil {
			t.Fatal(err)
		}
		return p
	}
	flip := func(sha string) {
		tmp := filepath.Join(engines, ".current-test")
		_ = os.Remove(tmp)
		if err := os.Symlink(sha, tmp); err != nil {
			t.Fatal(err)
		}
		if err := os.Rename(tmp, filepath.Join(engines, "current")); err != nil {
			t.Fatal(err)
		}
	}
	static := put("aaaaaaaaaaaa", "")
	dynamic := put("bbbbbbbbbbbb", ldso)
	engine := filepath.Join(engines, "current", "claude")

	saved := struct {
		bridge, bwrap, helper, etc, ca, sock, landlock, root string
		allow                                                multi
		lxBwrap                                              bool
		lxBridge                                             string
	}{*bridgePath, *bwrapBin, *sandboxHelper, *sandboxEtc, *caBundle, *toolsSock, *landlockMode, *agentRoot, allowCmd, lx.bwrap, lx.bridgeReal}
	t.Cleanup(func() {
		*bridgePath, *bwrapBin, *sandboxHelper, *sandboxEtc, *caBundle, *toolsSock, *landlockMode, *agentRoot = saved.bridge, saved.bwrap, saved.helper, saved.etc, saved.ca, saved.sock, saved.landlock, saved.root
		allowCmd, lx.bwrap, lx.bridgeReal = saved.allow, saved.lxBwrap, saved.lxBridge
	})
	*bridgePath, *bwrapBin, *sandboxHelper, *sandboxEtc = filepath.Join(base, "app", "current", "native", "mycel-bridge"), "/usr/bin/bwrap", filepath.Join(base, "root", "mycel-sandbox"), filepath.Join(base, "root", "sandbox-etc")
	*caBundle, *toolsSock, *landlockMode, *agentRoot = "/etc/ssl/certs/ca-certificates.crt", filepath.Join(base, "run", "tools", "tools.sock"), "required", filepath.Join(base, "agent")
	allowCmd, lx.bwrap, lx.bridgeReal = multi{engine}, true, *bridgePath

	turn := func() string {
		te := &turnEnv{chat: filepath.Join(base, "agent", "c_1"), bridge: *bridgePath}
		cmd, _, err := te.command(engine, []string{"--version"}, te.chat, te.chat)
		if err != nil {
			t.Fatal(err)
		}
		return strings.Join(cmd.Args, " ")
	}

	flip("aaaaaaaaaaaa") // the launcher starts on the static program (its start check, as setupBwrap runs it)
	if err := checkAllowCmds(); err != nil {
		t.Fatal(err)
	}
	if _, interp, err := engineInterp(engine); err != nil || interp != "" {
		t.Fatalf("static: %q %v", interp, err)
	}
	if argv := turn(); strings.Contains(argv, ldso) || !strings.Contains(argv, "--exec-allow "+filepath.Dir(static)) {
		t.Fatalf("static turn: %s", argv)
	}

	flip("bbbbbbbbbbbb") // an update installs the pinned (dynamic) program, the launcher keeps running
	argv := turn()
	if !strings.Contains(argv, "--exec-allow "+ldso) || !strings.Contains(argv, "--exec-allow "+filepath.Dir(dynamic)) || strings.Contains(argv, "aaaaaaaaaaaa") {
		t.Fatalf("after the switch the turn must allow the new program's folder and its interpreter: %s", argv)
	}

	flip("aaaaaaaaaaaa") // a roll-back goes the other way: the interpreter is no longer allowed
	if argv := turn(); strings.Contains(argv, ldso) {
		t.Fatalf("after the roll-back: %s", argv)
	}

	// an interpreter that is a folder, or a file in the agent root (it would be exec-allowed): refused
	if err := os.MkdirAll(*agentRoot, 0o700); err != nil {
		t.Fatal(err)
	}
	inRootLd := filepath.Join(*agentRoot, "ld.so")
	if err := os.WriteFile(inRootLd, []byte("ld.so"), 0o755); err != nil {
		t.Fatal(err)
	}
	for i, bad := range map[string]string{"cccccccccccc": filepath.Dir(ldso), "dddddddddddd": inRootLd} {
		put(i, bad)
		flip(i)
		if _, _, err := engineInterp(engine); err == nil || !strings.Contains(err.Error(), "ELF interpreter") {
			t.Fatalf("interpreter %s: %v", bad, err)
		}
	}

	// current switched into the agent root (the engine account's own files): refused at the turn, as at start
	inRoot := filepath.Join(*agentRoot, "claude")
	if err := os.WriteFile(inRoot, testELF(t, ""), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(filepath.Join(engines, "current")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(*agentRoot, filepath.Join(engines, "current")); err != nil {
		t.Fatal(err)
	}
	te := &turnEnv{chat: filepath.Join(base, "agent", "c_1"), bridge: *bridgePath}
	if _, _, err := te.command(engine, nil, te.chat, te.chat); err == nil || !strings.Contains(err.Error(), "agent root") {
		t.Fatalf("an engine in the agent root: %v", err)
	}
}
