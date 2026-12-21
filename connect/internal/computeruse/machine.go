package computeruse

import (
	"context"
	"strings"
)

// Permissions is what the system lets Connect do on the desktop.
type Permissions struct {
	Accessibility   bool   `json:"accessibility"`
	ScreenRecording bool   `json:"screen_recording"`
	Input           string `json:"input,omitempty"` // why desktop input can't run, or ""
}

// CurrentPermissions asks the system now.
func CurrentPermissions() Permissions { return permissions() }

// RequestPermissions shows the system's own prompts where it has any (the Mac).
func RequestPermissions() { requestPermissions() }

// Machine is this computer: Connect's browser and the desktop.
type Machine struct {
	Browser *Browser
	Desktop *Desktop
}

func (m *Machine) Run(ctx context.Context, cmd Command) Result {
	if strings.HasPrefix(cmd.Action, "desktop_") {
		return m.Desktop.Run(ctx, cmd)
	}
	return m.Browser.Run(ctx, cmd)
}

func (m *Machine) Risk(ctx context.Context, cmd Command) string {
	if strings.HasPrefix(cmd.Action, "desktop_") {
		return ""
	}
	return m.Browser.Risk(ctx, cmd)
}

// Preview is the screen the step would act on: the browser tab, or the
// desktop. Best effort: a prompt without a picture still asks.
func (m *Machine) Preview(ctx context.Context, cmd Command) string {
	var shot string
	if strings.HasPrefix(cmd.Action, "desktop_") {
		shot, _ = m.Desktop.Screenshot()
	} else if cmd.Action != "open_url" {
		shot, _ = m.Browser.screenshot(ctx)
	}
	return shot
}
