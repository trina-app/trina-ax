package main

import (
	"crypto/sha256"
	"encoding/hex"
	"path/filepath"
	"regexp"
	"strings"
)

var pairNonSlug = regexp.MustCompile(`[^a-z0-9]+`)

// PairPipeName is the Windows app's pipe for this user in this Windows session (pure; the app makes the same name:
// desktop/src/common/chrome-pair.ts chromePairPipeName, and both tests check one value). Two sessions of one user
// (the console and a remote desktop) get two pipes.
func PairPipeName(dataDir, domain, user, session string) string {
	return `\\.\pipe\` + pairSlug(dataDir) + "-chrome-pair-" + pairUserHash(domain, user, session)
}

func pairSlug(dataDir string) string {
	return strings.Trim(pairNonSlug.ReplaceAllString(strings.ToLower(dataDir), "-"), "-")
}

func pairUserHash(domain, user, session string) string {
	sum := sha256.Sum256([]byte(strings.ToLower(domain + `\` + user + "|" + session)))
	return hex.EncodeToString(sum[:])[:16]
}

// PairKeyFile is where the Windows app keeps its per-run key for this user and session (pure; the app's
// chromePairKeyFile names the same file, and both tests check one value)
func PairKeyFile(localAppData, dataDir, domain, user, session string) string {
	return filepath.Join(localAppData, dataDir, "chrome", "pair-"+pairUserHash(domain, user, session)+".key")
}
