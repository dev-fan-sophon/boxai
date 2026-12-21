//go:build darwin && !cgo

package computeruse

import "errors"

// Connect's Mac builds use cgo; a build without it has no CoreGraphics.
var errNoInput = errors.New("desktop control needs a build of Connect with cgo")

func inputUnsupported() string     { return errNoInput.Error() }
func screenPermissionHint() string { return "" }
func permissions() Permissions     { return Permissions{Input: inputUnsupported()} }
func requestPermissions()          {}
func clickAt(int, int) error       { return errNoInput }
func typeText(string) error        { return errNoInput }
func pressKey(keyCombo) error      { return errNoInput }
