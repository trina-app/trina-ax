package main

// The last check of each automatic updater, and why it did or did not install (plan 20261129-1812-update-skip-reason):
//   - root/update-last.json: every `mycel-ctl update` run (the update timer's --only-if-needs-root --scheduled, an
//     administrator's run, the control plane's) writes when it ended, what it did and why (noteLast). Root's file, 0644:
//     the app reads it for its update status (server/src/system/ops.ts lastAutoChecks, UpdateStatus.lastChecks.root).
//   - data/update-auto-check.json: the app's own hourly check of app-only releases (ops.ts noteAutoCheck), the server
//     account's file; `mycel-ctl status` only shows it.
// Before this, a skipped run said why only on stdout (the journal) and the app's hourly check mostly said nothing, so
// a server that stayed on an older version left us guessing which updater skipped it, and why.

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// urlQueryRe: a URL's query and fragment; a feed URL with ?token= must never reach the record (or the app's UI)
var urlQueryRe = regexp.MustCompile(`(?i)\b([a-z][a-z0-9+.-]*://[^\s?#"'<>]*)[?#][^\s"'<>]*`)

func withoutURLQueries(s string) string { return urlQueryRe.ReplaceAllString(s, "$1") }

const updateLastFile = "update-last.json"

// updateLast is one check's record (the app's shape: UpdateCheckRecord in shared/src/api/system.ts, plus code).
type updateLast struct {
	At time.Time `json:"at"`
	// Result: installed | skipped | failed
	Result string `json:"result"`
	// Code: this run's result (ok, rolled_back, verify_failed, busy, error) or the app's decision (outside_window, ...)
	Code   string `json:"code,omitempty"`
	From   string `json:"from,omitempty"`
	To     string `json:"to,omitempty"`
	Reason string `json:"reason"`
	// Scheduled / OnlyIfNeedsRoot: the update timer's run (--scheduled, --only-if-needs-root)
	Scheduled       bool `json:"scheduled,omitempty"`
	OnlyIfNeedsRoot bool `json:"onlyIfNeedsRoot,omitempty"`
	// Engines: the AI engines' steps of the run (engines.go), reasons short and scrubbed
	Engines []EngineStep `json:"engines,omitempty"`
}

// lastOf: the record of a finished run.
func lastOf(res *UpdateResult, at time.Time, scheduled, onlyRoot bool) updateLast {
	l := updateLast{At: at.UTC().Truncate(time.Second), Code: res.Result, From: res.From, To: res.To, Reason: res.Detail, Scheduled: scheduled, OnlyIfNeedsRoot: onlyRoot}
	var switched []string
	for _, s := range res.Engines {
		s.Reason = scrubReason(s.Reason)
		if len(s.Reason) > 120 {
			s.Reason = s.Reason[:116] + "..."
		}
		l.Engines = append(l.Engines, s)
		if s.Step == "switch" && s.Result == "ok" {
			switched = append(switched, s.Engine+" "+orNone(s.From)+" to "+s.To)
		}
	}
	switch {
	case res.Result != "ok":
		l.Result = "failed"
		if l.Reason == "" {
			l.Reason = res.Result
		}
	case len(switched) > 0 && (res.Skipped || (!res.RootUpdated && !res.AppUpdated)):
		// only the AI engines caught up with the root lock
		l.Result = "installed"
		l.Reason = "updated the AI engines (" + strings.Join(switched, ", ") + ")"
	case res.Skipped || (!res.RootUpdated && !res.AppUpdated):
		l.Result = "skipped"
		if l.Reason == "" {
			l.Reason = "nothing to install"
		}
	default:
		l.Result = "installed"
		what := "the app"
		switch {
		case res.RootUpdated && res.AppUpdated:
			what = "root files and the app"
		case res.RootUpdated:
			what = "root files"
		}
		l.Reason = fmt.Sprintf("updated %s from %s to %s", what, orNone(res.From), orNone(res.To))
		if res.Detail != "" {
			l.Reason += "; " + res.Detail
		}
		if len(switched) > 0 {
			l.Reason += "; AI engines: " + strings.Join(switched, ", ")
		}
	}
	l.Reason = withoutURLQueries(l.Reason)
	if len(l.Reason) > 300 {
		l.Reason = l.Reason[:296] + "..."
	}
	return l
}

// noteLast writes root/update-last.json for a finished run. A file that cannot be written loses the status line only.
func noteLast(e *env, l updateLast) {
	b, err := json.Marshal(l)
	if err != nil {
		return
	}
	_ = writeRootFile(e.root(updateLastFile), append(b, '\n'), 0o644)
}

// readLast reads root's record (nil: none or not root's).
func readLast(e *env) *updateLast {
	b, err := readRootFile(e.root(updateLastFile), 8<<10)
	if err != nil {
		return nil
	}
	var l updateLast
	if json.Unmarshal(b, &l) != nil || l.Result == "" {
		return nil
	}
	return &l
}

// readAppLast reads the app's own last check (data/update-auto-check.json, the server account's file; nil: none).
func readAppLast(base string) *updateLast {
	b, err := readSmall(filepath.Join(base, "data", "update-auto-check.json"), 16<<10)
	if err != nil {
		return nil
	}
	var l updateLast
	if json.Unmarshal(b, &l) != nil || l.Result == "" {
		return nil
	}
	return &l
}

func (l *updateLast) String() string {
	return fmt.Sprintf("%s %s: %s", l.At.UTC().Format(time.RFC3339), l.Result, l.Reason)
}
