package computeruse

import (
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"

	"github.com/yetone/magpie/internal/proc"
)

// Linux drives the mouse and keyboard with xdotool, which works in an X11
// session (and for X11 windows under XWayland).
func inputUnsupported() string {
	if _, err := exec.LookPath("xdotool"); err != nil {
		return "Desktop control on Linux needs xdotool; install it with your package manager"
	}
	if os.Getenv("DISPLAY") == "" {
		return "Desktop control on Linux needs an X11 session"
	}
	return ""
}

func screenPermissionHint() string { return "" }

func permissions() Permissions {
	return Permissions{Accessibility: true, ScreenRecording: true, Input: inputUnsupported()}
}

func requestPermissions() {}

func xdotool(args ...string) error {
	out, err := proc.Command("xdotool", args...).CombinedOutput()
	if err != nil {
		if msg := strings.TrimSpace(string(out)); msg != "" {
			return errors.New("xdotool: " + msg)
		}
		return err
	}
	return nil
}

func clickAt(x, y int) error {
	return xdotool("mousemove", "--sync", strconv.Itoa(x), strconv.Itoa(y), "click", "1")
}

func typeText(text string) error {
	return xdotool("type", "--delay", "15", "--", text)
}

var xKeys = map[string]string{
	"enter": "Return", "tab": "Tab", "escape": "Escape", "backspace": "BackSpace", "delete": "Delete",
	"space": "space", "arrowup": "Up", "arrowdown": "Down", "arrowleft": "Left", "arrowright": "Right",
	"home": "Home", "end": "End", "pageup": "Prior", "pagedown": "Next",
}

func pressKey(c keyCombo) error {
	key, ok := xKeys[c.Key]
	if !ok {
		key = c.Key
		if len(key) > 1 && key[0] == 'f' {
			key = "F" + key[1:]
		}
	}
	var parts []string
	if c.Ctrl {
		parts = append(parts, "ctrl")
	}
	if c.Alt {
		parts = append(parts, "alt")
	}
	if c.Shift {
		parts = append(parts, "shift")
	}
	if c.Meta {
		parts = append(parts, "super")
	}
	return xdotool("key", "--", strings.Join(append(parts, key), "+"))
}
