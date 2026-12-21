package computeruse

import (
	"errors"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Windows drives the mouse and keyboard with SendInput, no cgo. Coordinates
// are the screen's physical pixels, as Connect is DPI aware.

var (
	user32           = windows.NewLazySystemDLL("user32.dll")
	procSendInput    = user32.NewProc("SendInput")
	procSetCursorPos = user32.NewProc("SetCursorPos")
)

const (
	inputMouse    = 0
	inputKeyboard = 1
	mouseLeftDown = 0x0002
	mouseLeftUp   = 0x0004
	keyExtended   = 0x0001
	keyUpFlag     = 0x0002
	keyUnicode    = 0x0004
	vkShift       = 0x10
	vkControl     = 0x11
	vkMenu        = 0x12
	vkLeftWindows = 0x5B
)

// The INPUT union, by its two members. keyEvent is padded to mouseEvent's
// size, which is INPUT's on 386, amd64 and arm64 alike.
type mouseInput struct {
	dx, dy                 int32
	mouseData, flags, time uint32
	extra                  uintptr
}
type keybdInput struct {
	vk, scan    uint16
	flags, time uint32
	extra       uintptr
}
type mouseEvent struct {
	typ uint32
	mi  mouseInput
}
type keyEvent struct {
	typ uint32
	ki  keybdInput
	_   [8]byte
}

// Compile-time check that both members make an INPUT of one size.
var _ = [1]byte{}[unsafe.Sizeof(mouseEvent{})-unsafe.Sizeof(keyEvent{})]

func inputUnsupported() string     { return "" }
func screenPermissionHint() string { return "" }
func permissions() Permissions     { return Permissions{Accessibility: true, ScreenRecording: true} }
func requestPermissions()          {}

var errRefused = errors.New("Windows refused the input; a window running as administrator may be in front")

func sendKeys(events []keyEvent) error {
	if len(events) == 0 {
		return nil
	}
	n, _, _ := procSendInput.Call(uintptr(len(events)), uintptr(unsafe.Pointer(&events[0])), unsafe.Sizeof(events[0]))
	if int(n) != len(events) {
		return errRefused
	}
	return nil
}

func clickAt(x, y int) error {
	if ok, _, _ := procSetCursorPos.Call(uintptr(int32(x)), uintptr(int32(y))); ok == 0 {
		return errRefused
	}
	events := []mouseEvent{{typ: inputMouse, mi: mouseInput{flags: mouseLeftDown}}, {typ: inputMouse, mi: mouseInput{flags: mouseLeftUp}}}
	n, _, _ := procSendInput.Call(uintptr(len(events)), uintptr(unsafe.Pointer(&events[0])), unsafe.Sizeof(events[0]))
	if int(n) != len(events) {
		return errRefused
	}
	return nil
}

// typeText sends each UTF-16 unit as a Unicode key, so Vietnamese and any
// other text types the same whatever the keyboard layout.
func typeText(text string) error {
	var events []keyEvent
	for _, u := range utf16.Encode([]rune(text)) {
		events = append(events,
			keyEvent{typ: inputKeyboard, ki: keybdInput{scan: u, flags: keyUnicode}},
			keyEvent{typ: inputKeyboard, ki: keybdInput{scan: u, flags: keyUnicode | keyUpFlag}})
	}
	return sendKeys(events)
}

var virtualKeys = map[string]uint16{
	"enter": 0x0D, "tab": 0x09, "escape": 0x1B, "backspace": 0x08, "delete": 0x2E, "space": 0x20,
	"arrowleft": 0x25, "arrowup": 0x26, "arrowright": 0x27, "arrowdown": 0x28,
	"home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22,
	"f1": 0x70, "f2": 0x71, "f3": 0x72, "f4": 0x73, "f5": 0x74, "f6": 0x75,
	"f7": 0x76, "f8": 0x77, "f9": 0x78, "f10": 0x79, "f11": 0x7A, "f12": 0x7B,
}

var extendedKeys = map[uint16]bool{0x2E: true, 0x25: true, 0x26: true, 0x27: true, 0x28: true, 0x24: true, 0x23: true, 0x21: true, 0x22: true}

func pressKey(c keyCombo) error {
	vk, ok := virtualKeys[c.Key]
	if !ok {
		if len(c.Key) != 1 || !(c.Key[0] >= 'a' && c.Key[0] <= 'z' || c.Key[0] >= '0' && c.Key[0] <= '9') {
			return errors.New("unknown key " + c.Key)
		}
		vk = uint16(c.Key[0])
		if vk >= 'a' {
			vk -= 'a' - 'A'
		}
	}
	var mods []uint16
	if c.Ctrl {
		mods = append(mods, vkControl)
	}
	if c.Alt {
		mods = append(mods, vkMenu)
	}
	if c.Shift {
		mods = append(mods, vkShift)
	}
	if c.Meta {
		mods = append(mods, vkLeftWindows)
	}
	var events []keyEvent
	for _, m := range mods {
		events = append(events, keyEvent{typ: inputKeyboard, ki: keybdInput{vk: m}})
	}
	var ext uint32
	if extendedKeys[vk] {
		ext = keyExtended
	}
	events = append(events,
		keyEvent{typ: inputKeyboard, ki: keybdInput{vk: vk, flags: ext}},
		keyEvent{typ: inputKeyboard, ki: keybdInput{vk: vk, flags: ext | keyUpFlag}})
	for i := len(mods) - 1; i >= 0; i-- {
		events = append(events, keyEvent{typ: inputKeyboard, ki: keybdInput{vk: mods[i], flags: keyUpFlag}})
	}
	return sendKeys(events)
}
