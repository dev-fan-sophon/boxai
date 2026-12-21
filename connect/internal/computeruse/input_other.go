//go:build !linux && !windows && !darwin

package computeruse

import "errors"

var errNoInput = errors.New("desktop control is not supported on this system")

func inputUnsupported() string     { return errNoInput.Error() }
func screenPermissionHint() string { return "" }
func permissions() Permissions     { return Permissions{Input: inputUnsupported()} }
func requestPermissions()          {}
func clickAt(int, int) error       { return errNoInput }
func typeText(string) error        { return errNoInput }
func pressKey(keyCombo) error      { return errNoInput }
