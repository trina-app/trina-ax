//go:build !linux

package main

import "fmt"

// cmdDevenvACL: POSIX ACLs and O_PATH are Linux's (devenvacl_linux.go)
func cmdDevenvACL(e *env, args []string) (int, error) {
	return 2, fmt.Errorf("devenv-acl: Linux only")
}
