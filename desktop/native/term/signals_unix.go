//go:build darwin || linux

package main

import (
	"os"
	"os/signal"
	"syscall"
)

// watchSignals: the app may be gone while the helper still ends the tab's processes, so a write to its closed pipe must
// fail, not end the helper (SIGPIPE ignored). SIGTERM, SIGHUP and SIGINT end the tab first, then the helper.
func watchSignals(s session) {
	signal.Ignore(syscall.SIGPIPE)
	c := make(chan os.Signal, 1)
	signal.Notify(c, syscall.SIGTERM, syscall.SIGHUP, syscall.SIGINT)
	go func() {
		<-c
		s.end()
		os.Exit(0)
	}()
}
