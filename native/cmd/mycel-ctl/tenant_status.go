package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

// TenantStatus is `mycel-ctl status --json`: what ax-hostd reports for this tenant every 60 s (control-plane 3.5.3,
// shared/src/cloud-protocol/tenant-commands.ts TenantStatus). The contract is STRICT: exactly these fields, no names,
// mail addresses, IPs, chat content or tokens; a field more and the control plane drops the whole status.
type TenantStatus struct {
	At                  string            `json:"at"`
	KitVersion          string            `json:"kitVersion"`
	RootVersion         string            `json:"rootVersion"`
	App                 TenantApp         `json:"app"`
	SetupNeeded         *bool             `json:"setupNeeded"`
	ActiveMembers       *int              `json:"activeMembers"`
	Queue               *TenantQueue      `json:"queue"`
	Relay               *TenantRelay      `json:"relay"`
	LastLocalBackup     *TenantBackup     `json:"lastLocalBackup"`
	LastUploadedLocalID *string           `json:"lastUploadedLocalId"`
	Overall             string            `json:"overall"`
	Checks              []TenantCheck     `json:"checks"`
	AI                  TenantAI          `json:"ai"`
	CredentialsKey      TenantKey         `json:"credentialsKey"`
	Resources           TenantResources   `json:"resources"`
	Update              TenantUpdateState `json:"update"`
	// Onboarding is optional in the contract and opt-in (status --json --onboarding): left out without the flag, and
	// when admin.js does not give a whole valid block (an older app, no account yet).
	Onboarding *TenantOnboarding `json:"onboarding,omitempty"`
}

// TenantOnboarding: the team's first days, counts and yes/no only (TenantOnboarding in tenant-commands.ts).
type TenantOnboarding struct {
	Day                 int  `json:"day"`
	PackInstalled       bool `json:"packInstalled"`
	ProfileSaved        bool `json:"profileSaved"`
	InviteMade          bool `json:"inviteMade"`
	MembersJoined       int  `json:"membersJoined"`
	PeopleAnswered      int  `json:"peopleAnswered"`
	MembersWithFirstRun int  `json:"membersWithFirstRun"`
	BestSkillRunners    int  `json:"bestSkillRunners"`
	GoalReached         bool `json:"goalReached"`
}

// onboardingKeys: every key of the block; a block without one of them (or with null for one) is not taken.
var onboardingKeys = []string{"day", "packInstalled", "profileSaved", "inviteMade", "membersJoined", "peopleAnswered", "membersWithFirstRun", "bestSkillRunners", "goalReached"}

// parseOnboarding: the block admin.js gave, or nil when it is absent, null, partial, of the wrong types or out of the
// contract's range (a bad block drops only itself, never the status). Unknown keys are left behind (the struct).
func parseOnboarding(raw json.RawMessage) *TenantOnboarding {
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var keys map[string]json.RawMessage
	if json.Unmarshal(raw, &keys) != nil {
		return nil
	}
	for _, k := range onboardingKeys {
		if v, ok := keys[k]; !ok || string(v) == "null" {
			return nil
		}
	}
	var o TenantOnboarding
	if json.Unmarshal(raw, &o) != nil {
		return nil
	}
	in := func(n, max int) bool { return n >= 0 && n <= max }
	if !in(o.Day, 100_000) || !in(o.MembersJoined, 1_000_000) || !in(o.PeopleAnswered, 1_000_000) ||
		!in(o.MembersWithFirstRun, 1_000_000) || !in(o.BestSkillRunners, 1_000_000) {
		return nil
	}
	return &o
}

type TenantApp struct {
	Version       *string `json:"version"`
	Health        string  `json:"health"` // ok | fail | down
	SchemaApplied *int    `json:"schemaApplied"`
	ReaderLevel   *int    `json:"readerLevel"`
	UptimeSec     *int    `json:"uptimeSec"`
}
type TenantQueue struct {
	Running int `json:"running"`
	Queued  int `json:"queued"`
}
type TenantRelay struct {
	State  string  `json:"state"`
	Detail *string `json:"detail"`
}
type TenantBackup struct {
	ID string `json:"id"`
	At string `json:"at"`
}
type TenantCheck struct {
	ID     string `json:"id"`
	Status string `json:"status"`
}
type TenantAI struct {
	Claude string `json:"claude"`
	Codex  string `json:"codex"`
}
type TenantKey struct {
	Present bool `json:"present"`
	Version *int `json:"version"`
}
type TenantResources struct {
	MemCurrent        uint64  `json:"memCurrent"`
	MemMax            uint64  `json:"memMax"`
	OomKills          uint64  `json:"oomKills"`
	CPUPressureSome10 float64 `json:"cpuPressureSome10"`
	IOPressureSome10  float64 `json:"ioPressureSome10"`
	DiskUsed          uint64  `json:"diskUsed"`
	DiskTotal         uint64  `json:"diskTotal"`
}
type TenantUpdateState struct {
	Running bool    `json:"running"`
	Step    *string `json:"step"`
}

// appStatusPart is what admin.js cloud-status prints (server/src/system/cloud-tenant.ts AppTenantStatus).
type appStatusPart struct {
	SetupNeeded         *bool         `json:"setupNeeded"`
	ActiveMembers       *int          `json:"activeMembers"`
	Queue               *TenantQueue  `json:"queue"`
	Relay               *TenantRelay  `json:"relay"`
	LastLocalBackup     *TenantBackup `json:"lastLocalBackup"`
	LastUploadedLocalID *string       `json:"lastUploadedLocalId"`
	Overall             string        `json:"overall"`
	Checks              []TenantCheck `json:"checks"`
	AI                  *TenantAI     `json:"ai"`
	CredentialsKey      *TenantKey    `json:"credentialsKey"`
	// decoded on its own: a bad block is dropped, never the rest of the app's part
	Onboarding json.RawMessage `json:"onboarding"`
	// the bytes the plan counts (the team's data, server/src/system/storage.ts): reported as resources.diskUsed instead
	// of statfs, so the software we install is not charged to the team. null: no plan or no measurement yet
	TeamDataBytes *float64 `json:"teamDataBytes"`
}

var (
	checkStatus = map[string]bool{"ok": true, "warn": true, "fail": true, "unknown": true}
	relayStates = map[string]bool{"connected": true, "connecting": true, "offline": true, "replaced": true, "not_registered": true, "disabled": true}
	aiStates    = map[string]bool{"none": true, "ok": true, "problem": true}
)

func limit(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

// tenantStatus collects the status; the app's part comes from admin.js (as the server account), the rest from here.
// onboarding: the reader asked for TenantStatus.onboarding (admin.js counts it only then).
func (t *tenant) tenantStatus(onboarding bool) TenantStatus {
	s := TenantStatus{
		At: t.e.now().UTC().Format(time.RFC3339), KitVersion: limit(t.in.Version, 40), RootVersion: limit(rootVersion(t.e), 40),
		Overall: "unknown", Checks: []TenantCheck{}, AI: TenantAI{Claude: "none", Codex: "none"},
	}
	s.App = appHealth(t.in.Port, 3*time.Second)
	var teamData *float64
	adminArgs := []string{"cloud-status"}
	if onboarding {
		adminArgs = append(adminArgs, "--onboarding")
	}
	if raw, err := t.admin(nil, 8*time.Second, adminArgs...); err == nil {
		var a appStatusPart
		if json.Unmarshal(raw, &a) == nil {
			s.SetupNeeded, s.ActiveMembers, s.Queue, s.LastLocalBackup = a.SetupNeeded, a.ActiveMembers, a.Queue, a.LastLocalBackup
			if a.LastUploadedLocalID != nil && localIDRE.MatchString(*a.LastUploadedLocalID) {
				s.LastUploadedLocalID = a.LastUploadedLocalID
			}
			if a.LastLocalBackup != nil && !localIDRE.MatchString(a.LastLocalBackup.ID) {
				s.LastLocalBackup = nil
			}
			if a.Relay != nil && relayStates[a.Relay.State] {
				r := *a.Relay
				if r.Detail != nil && !regexpCode.MatchString(*r.Detail) {
					r.Detail = nil
				}
				s.Relay = &r
			}
			if checkStatus[a.Overall] {
				s.Overall = a.Overall
			}
			for _, c := range a.Checks {
				if len(s.Checks) < 100 && checkIDRE.MatchString(c.ID) && checkStatus[c.Status] {
					s.Checks = append(s.Checks, c)
				}
			}
			if a.AI != nil && aiStates[a.AI.Claude] && aiStates[a.AI.Codex] {
				s.AI = *a.AI
			}
			if a.CredentialsKey != nil {
				s.CredentialsKey = *a.CredentialsKey
			}
			// only when asked; only the known fields (the struct), every one of them, whole numbers in range
			if onboarding {
				s.Onboarding = parseOnboarding(a.Onboarding)
			}
			teamData = a.TeamDataBytes
		}
	}
	// root's own check: the engines against the pins of the app that runs (engines.go), so an engine an update could not
	// bring in is never silent (2026-12-13: two servers ran a Claude Code six weeks older than their pin)
	if c := engineCheck(engineStatuses(t.e, t.in, runtime.GOARCH)); c != "" && len(s.Checks) < 100 {
		s.Checks = append(s.Checks, TenantCheck{ID: "engine_pin", Status: c})
	}
	s.Resources = machineResources(t.in.Base)
	s.Resources.DiskUsed = diskUsedOf(s.Resources.DiskUsed, teamData)
	s.Update = TenantUpdateState{Running: updateRunning(t.e.root(".update.lock"))}
	return s
}

var (
	regexpCode = regexp.MustCompile(`^[a-z0-9_]{1,40}$`)
	checkIDRE  = regexp.MustCompile(`^[a-z0-9_.-]{1,64}$`)
)

// appHealth: GET /api/health on this machine (version, schema and uptime are answered to local callers).
func appHealth(port int, timeout time.Duration) TenantApp {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", fmt.Sprintf("http://127.0.0.1:%d/api/health", port), nil)
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		return TenantApp{Health: "down"}
	}
	defer r.Body.Close()
	var h struct {
		OK      bool    `json:"ok"`
		Version *string `json:"version"`
		Schema  *struct {
			Applied     int `json:"applied"`
			ReaderLevel int `json:"readerLevel"`
		} `json:"schema"`
		UptimeSec *float64 `json:"uptimeSec"`
	}
	b, _ := io.ReadAll(io.LimitReader(r.Body, 64<<10))
	if json.Unmarshal(b, &h) != nil {
		return TenantApp{Health: "fail"}
	}
	a := TenantApp{Health: "fail"}
	if r.StatusCode == 200 && h.OK {
		a.Health = "ok"
	}
	if h.Version != nil {
		v := limit(*h.Version, 40)
		a.Version = &v
	}
	if h.Schema != nil {
		ap, rl := h.Schema.Applied, h.Schema.ReaderLevel
		a.SchemaApplied, a.ReaderLevel = &ap, &rl
	}
	if h.UptimeSec != nil {
		u := int(*h.UptimeSec)
		a.UptimeSec = &u
	}
	return a
}

// machineResources: memory, OOM kills and pressure of this VM (/proc), the data disk (statfs of the base).
func machineResources(base string) TenantResources {
	var r TenantResources
	if f, err := os.Open("/proc/meminfo"); err == nil {
		var total, avail uint64
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			fs := strings.Fields(sc.Text())
			if len(fs) < 2 {
				continue
			}
			n, _ := strconv.ParseUint(fs[1], 10, 64)
			switch fs[0] {
			case "MemTotal:":
				total = n * 1024
			case "MemAvailable:":
				avail = n * 1024
			}
		}
		f.Close()
		r.MemMax = total
		if total > avail {
			r.MemCurrent = total - avail
		}
	}
	if b, err := os.ReadFile("/proc/vmstat"); err == nil {
		for _, l := range strings.Split(string(b), "\n") {
			if v, ok := strings.CutPrefix(l, "oom_kill "); ok {
				r.OomKills, _ = strconv.ParseUint(strings.TrimSpace(v), 10, 64)
			}
		}
	}
	r.CPUPressureSome10 = psiSome10("/proc/pressure/cpu")
	r.IOPressureSome10 = psiSome10("/proc/pressure/io")
	if total, _, used, err := diskUsage(base); err == nil {
		r.DiskTotal, r.DiskUsed = total, used
	}
	return r
}

// diskUsedOf: resources.diskUsed is the team's data when the app reports it (a whole, non-negative number of bytes
// below 2^53), else statfs used.
func diskUsedOf(statfsUsed uint64, teamData *float64) uint64 {
	if teamData == nil || *teamData < 0 || *teamData >= 1<<53 || *teamData != *teamData {
		return statfsUsed
	}
	return uint64(*teamData)
}

// psiSome10: "some avg10=1.23 …" of a /proc/pressure file (0 without PSI).
func psiSome10(p string) float64 {
	b, err := os.ReadFile(p)
	if err != nil {
		return 0
	}
	for _, l := range strings.Split(string(b), "\n") {
		if !strings.HasPrefix(l, "some ") {
			continue
		}
		for _, f := range strings.Fields(l) {
			if v, ok := strings.CutPrefix(f, "avg10="); ok {
				x, _ := strconv.ParseFloat(v, 64)
				if x < 0 {
					x = 0
				}
				return x
			}
		}
	}
	return 0
}

// updateRunning: an update holds root/.update.lock (lockUpdate). A shared, non-blocking lock that fails means one runs.
func updateRunning(p string) bool {
	f, err := os.OpenFile(p, os.O_RDONLY|unix.O_NOFOLLOW, 0)
	if err != nil {
		return false
	}
	defer f.Close()
	if err := unix.Flock(int(f.Fd()), unix.LOCK_SH|unix.LOCK_NB); err != nil {
		return true
	}
	_ = unix.Flock(int(f.Fd()), unix.LOCK_UN)
	return false
}
