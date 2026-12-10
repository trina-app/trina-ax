package main

import (
	"strings"
	"testing"
	"time"
)

// Every run's result becomes one record with a plain reason (updatelast.go): failed, skipped, installed.
func TestLastOfSaysWhy(t *testing.T) {
	at := time.Date(2026, 11, 30, 1, 2, 3, 456, time.UTC)
	cases := []struct {
		res         UpdateResult
		result, why string
		prefix      bool
	}{
		{UpdateResult{Result: "verify_failed", From: "0.22.0", To: "0.23.0", Detail: "bundle sha256 does not match the feed"}, "failed", "bundle sha256 does not match the feed", false},
		{UpdateResult{Result: "rolled_back", From: "0.22.0", To: "0.23.0"}, "failed", "rolled_back", false},
		{UpdateResult{Result: "error", Detail: "feed: Get \"https://releases.test\": dial tcp: connection refused"}, "failed", "feed: Get", true},
		{UpdateResult{Result: "ok", Skipped: true, Detail: "outside the update window 03:00-05:00 Asia/Seoul"}, "skipped", "outside the update window 03:00-05:00 Asia/Seoul", false},
		{UpdateResult{Result: "ok", Skipped: true, Detail: "automatic updates are off (t-update.timer disabled)"}, "skipped", "automatic updates are off", true},
		{UpdateResult{Result: "ok"}, "skipped", "nothing to install", false},
		{UpdateResult{Result: "ok", From: "0.22.0", To: "0.23.0", RootUpdated: true, AppUpdated: true}, "installed", "updated root files and the app from 0.22.0 to 0.23.0", false},
		{UpdateResult{Result: "ok", From: "0.22.0", To: "0.23.0", RootUpdated: true, Detail: "the app waits"}, "installed", "updated root files from 0.22.0 to 0.23.0; the app waits", false},
	}
	for _, c := range cases {
		l := lastOf(&c.res, at, true, true)
		if l.Result != c.result || (c.prefix && !strings.HasPrefix(l.Reason, c.why)) || (!c.prefix && l.Reason != c.why) || l.Code != c.res.Result || !l.At.Equal(at.Truncate(time.Second)) {
			t.Errorf("%+v -> %+v", c.res, l)
		}
	}
	// a feed URL's query (a token) never reaches the record
	q := lastOf(&UpdateResult{Result: "error", Detail: `feed: Get "https://releases.test/server/stable.json?token=s3cret#x": dial tcp: refused; also http://h/p?a=b`}, at, false, false)
	if strings.Contains(q.Reason, "s3cret") || strings.Contains(q.Reason, "a=b") || q.Reason != `feed: Get "https://releases.test/server/stable.json": dial tcp: refused; also http://h/p` {
		t.Fatalf("query left in: %q", q.Reason)
	}
	long := lastOf(&UpdateResult{Result: "error", Detail: strings.Repeat("x", 1000)}, at, false, false)
	if len(long.Reason) > 300 {
		t.Fatalf("reason not cut: %d", len(long.Reason))
	}
}
