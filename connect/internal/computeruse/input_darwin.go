//go:build darwin && cgo

package computeruse

/*
#cgo LDFLAGS: -framework ApplicationServices -framework CoreGraphics -framework CoreFoundation
#include <ApplicationServices/ApplicationServices.h>

static int axTrusted(int prompt) {
	const void *keys[] = { kAXTrustedCheckOptionPrompt };
	const void *values[] = { prompt ? kCFBooleanTrue : kCFBooleanFalse };
	CFDictionaryRef options = CFDictionaryCreate(NULL, keys, values, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
	Boolean trusted = AXIsProcessTrustedWithOptions(options);
	CFRelease(options);
	return trusted ? 1 : 0;
}

static int screenAccess(int request) {
	if (__builtin_available(macOS 10.15, *)) {
		return request ? CGRequestScreenCaptureAccess() : CGPreflightScreenCaptureAccess();
	}
	return 1;
}

static void post(CGEventRef event) {
	CGEventPost(kCGHIDEventTap, event);
	CFRelease(event);
}

static void clickAt(double x, double y) {
	CGPoint p = CGPointMake(x, y);
	post(CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, p, kCGMouseButtonLeft));
	post(CGEventCreateMouseEvent(NULL, kCGEventLeftMouseDown, p, kCGMouseButtonLeft));
	post(CGEventCreateMouseEvent(NULL, kCGEventLeftMouseUp, p, kCGMouseButtonLeft));
}

static void typeUnits(const UniChar *units, int n) {
	for (int i = 0; i < n; i++) {
		CGEventRef down = CGEventCreateKeyboardEvent(NULL, 0, true);
		CGEventKeyboardSetUnicodeString(down, 1, &units[i]);
		post(down);
		CGEventRef up = CGEventCreateKeyboardEvent(NULL, 0, false);
		CGEventKeyboardSetUnicodeString(up, 1, &units[i]);
		post(up);
	}
}

static void pressKey(CGKeyCode code, CGEventFlags flags) {
	CGEventRef down = CGEventCreateKeyboardEvent(NULL, code, true);
	CGEventSetFlags(down, flags);
	post(down);
	CGEventRef up = CGEventCreateKeyboardEvent(NULL, code, false);
	CGEventSetFlags(up, flags);
	post(up);
}
*/
import "C"

import (
	"errors"
	"unicode/utf16"
	"unsafe"
)

// The Mac posts CoreGraphics events. It needs the person to allow
// Accessibility (input) and Screen Recording (screenshots) for Connect in
// System Settings › Privacy & Security; the Account tab says so and asks.

const accessibilityHint = "macOS needs Accessibility permission for BoxAI Connect: System Settings › Privacy & Security › Accessibility"
const screenHint = "macOS needs Screen Recording permission for BoxAI Connect: System Settings › Privacy & Security › Screen Recording"

func inputUnsupported() string {
	if C.axTrusted(0) == 0 {
		return accessibilityHint
	}
	return ""
}

func screenPermissionHint() string {
	if C.screenAccess(0) == 0 {
		return screenHint
	}
	return ""
}

func permissions() Permissions {
	return Permissions{Accessibility: C.axTrusted(0) == 1, ScreenRecording: C.screenAccess(0) == 1, Input: inputUnsupported()}
}

// requestPermissions shows macOS's own prompts, which open System Settings.
func requestPermissions() {
	C.axTrusted(1)
	C.screenAccess(1)
}

func clickAt(x, y int) error {
	C.clickAt(C.double(x), C.double(y))
	return nil
}

func typeText(text string) error {
	units := utf16.Encode([]rune(text))
	if len(units) == 0 {
		return nil
	}
	C.typeUnits((*C.UniChar)(unsafe.Pointer(&units[0])), C.int(len(units)))
	return nil
}

// macKeys are ANSI key codes (HIToolbox Events.h).
var macKeys = map[string]C.CGKeyCode{
	"enter": 36, "tab": 48, "space": 49, "backspace": 51, "escape": 53, "delete": 117,
	"arrowleft": 123, "arrowright": 124, "arrowdown": 125, "arrowup": 126,
	"home": 115, "end": 119, "pageup": 116, "pagedown": 121,
	"f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
	"a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12,
	"w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23,
	"9": 25, "7": 26, "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40,
	"n": 45, "m": 46,
}

func pressKey(c keyCombo) error {
	code, ok := macKeys[c.Key]
	if !ok {
		return errors.New("unknown key " + c.Key)
	}
	var flags C.CGEventFlags
	if c.Ctrl {
		flags |= C.kCGEventFlagMaskControl
	}
	if c.Alt {
		flags |= C.kCGEventFlagMaskAlternate
	}
	if c.Shift {
		flags |= C.kCGEventFlagMaskShift
	}
	if c.Meta {
		flags |= C.kCGEventFlagMaskCommand
	}
	C.pressKey(code, flags)
	return nil
}
