package computeruse

import (
	"context"
	"errors"
	"image"
	"strings"
	"sync"

	"github.com/kbinani/screenshot"
)

// Desktop is the whole main screen: a screenshot, and the mouse and keyboard
// through each system's own input API (input_*.go).
type Desktop struct {
	mu     sync.Mutex
	bounds image.Rectangle
	shotW  int
	shotH  int
}

// Screenshot is the main display as base64 PNG.
func (d *Desktop) Screenshot() (string, error) {
	if screenshot.NumActiveDisplays() < 1 {
		return "", errors.New("no screen to capture (is a desktop session running?)")
	}
	bounds := screenshot.GetDisplayBounds(0)
	img, err := screenshot.CaptureRect(bounds)
	if err != nil {
		if hint := screenPermissionHint(); hint != "" {
			return "", errors.New(hint)
		}
		return "", err
	}
	shot, w, h, err := encodeShot(img)
	if err != nil {
		return "", err
	}
	d.mu.Lock()
	d.bounds, d.shotW, d.shotH = bounds, w, h
	d.mu.Unlock()
	return shot, nil
}

// toScreen maps a point in the last desktop screenshot to the screen's
// coordinates, which the input APIs take.
func (d *Desktop) toScreen(x, y float64) (int, int, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.shotW == 0 {
		return 0, 0, errors.New("take a desktop_screenshot first: click coordinates come from it")
	}
	if x < 0 || y < 0 || x > float64(d.shotW) || y > float64(d.shotH) {
		return 0, 0, errors.New("that point is outside the last desktop screenshot")
	}
	sx := d.bounds.Min.X + int(x*float64(d.bounds.Dx())/float64(d.shotW))
	sy := d.bounds.Min.Y + int(y*float64(d.bounds.Dy())/float64(d.shotH))
	return sx, sy, nil
}

// Run takes one desktop step.
func (d *Desktop) Run(ctx context.Context, cmd Command) Result {
	if why := inputUnsupported(); why != "" && cmd.Action != "desktop_screenshot" {
		return Result{Error: why}
	}
	var err error
	switch cmd.Action {
	case "desktop_screenshot":
	case "desktop_click":
		x, okx := number(cmd.Args["x"])
		y, oky := number(cmd.Args["y"])
		if !okx || !oky {
			return Result{Error: "desktop_click needs x and y"}
		}
		var sx, sy int
		if sx, sy, err = d.toScreen(x, y); err == nil {
			err = clickAt(sx, sy)
		}
	case "desktop_type":
		text, _ := cmd.Args["text"].(string)
		err = typeText(text)
	case "desktop_key":
		k, _ := cmd.Args["key"].(string)
		var c keyCombo
		if c, err = parseCombo(k); err == nil {
			err = pressKey(c)
		}
	default:
		return Result{Error: "unknown desktop action " + cmd.Action}
	}
	if err != nil {
		return Result{Error: err.Error()}
	}
	if ctx.Err() != nil {
		return Result{Error: ctx.Err().Error()}
	}
	shot, err := d.Screenshot()
	if err != nil {
		// The step ran; only the picture after it is missing.
		return Result{OK: true, Text: "No screenshot after the step: " + err.Error()}
	}
	return Result{OK: true, Screenshot: shot}
}

// keyCombo is a key with its modifiers, named the same on every system.
type keyCombo struct {
	Key                    string // lower case: "enter", "tab", "a", "f5"
	Ctrl, Alt, Shift, Meta bool
}

func parseCombo(combo string) (keyCombo, error) {
	var c keyCombo
	parts := strings.Split(combo, "+")
	for _, m := range parts[:len(parts)-1] {
		switch strings.ToLower(strings.TrimSpace(m)) {
		case "ctrl", "control":
			c.Ctrl = true
		case "alt", "option":
			c.Alt = true
		case "shift":
			c.Shift = true
		case "cmd", "meta", "command", "win", "super":
			c.Meta = true
		default:
			return c, errors.New("unknown modifier " + m)
		}
	}
	c.Key = strings.ToLower(strings.TrimSpace(parts[len(parts)-1]))
	switch c.Key {
	case "return":
		c.Key = "enter"
	case "esc":
		c.Key = "escape"
	case "del":
		c.Key = "delete"
	case "up", "down", "left", "right":
		c.Key = "arrow" + c.Key
	}
	if c.Key == "" {
		return c, errors.New("no key in " + combo)
	}
	return c, nil
}
