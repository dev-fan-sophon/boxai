package computeruse

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/chromedp/cdproto/input"
	"github.com/chromedp/cdproto/page"
	"github.com/chromedp/chromedp"
	"github.com/chromedp/chromedp/kb"
)

// Browser is a visible Chrome or Edge window with a profile of its own, so
// the portals the person signs in to there keep their cookies apart from
// their everyday browser. It starts on the first step and starts again if
// the person closed it.
type Browser struct {
	// ExecPath is the browser to run; FindBrowser's when empty.
	ExecPath string
	// DataDir is the profile folder Connect owns.
	DataDir string
	// Headless is for tests only: the person always sees the window.
	Headless bool
	// Flags are extra command-line switches, for tests (no-sandbox as root).
	Flags map[string]any

	mu          sync.Mutex
	allocCancel context.CancelFunc
	tab         context.Context
	tabCancel   context.CancelFunc
	// The last screenshot's size, and the page's in CSS pixels, to map the
	// agent's x, y from one to the other.
	shotW, shotH int
	cssW, cssH   float64
}

// FindBrowser is an installed Chrome or Edge, or "" when there is none.
func FindBrowser() string {
	var candidates []string
	switch runtime.GOOS {
	case "windows":
		for _, env := range []string{"ProgramFiles", "ProgramFiles(x86)", "LocalAppData"} {
			base := os.Getenv(env)
			if base == "" {
				continue
			}
			candidates = append(candidates,
				filepath.Join(base, `Google\Chrome\Application\chrome.exe`),
				filepath.Join(base, `Microsoft\Edge\Application\msedge.exe`))
		}
	case "darwin":
		home, _ := os.UserHomeDir()
		for _, root := range []string{"/Applications", filepath.Join(home, "Applications")} {
			candidates = append(candidates,
				filepath.Join(root, "Google Chrome.app/Contents/MacOS/Google Chrome"),
				filepath.Join(root, "Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
				filepath.Join(root, "Chromium.app/Contents/MacOS/Chromium"))
		}
	default:
		for _, name := range []string{"google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable", "chromium", "chromium-browser"} {
			if p, err := exec.LookPath(name); err == nil {
				candidates = append(candidates, p)
			}
		}
	}
	for _, p := range candidates {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return ""
}

// page is the browser's tab, started when needed.
func (b *Browser) page() (context.Context, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.tab != nil && b.tab.Err() == nil {
		return b.tab, nil
	}
	b.closeLocked()
	exe := b.ExecPath
	if exe == "" {
		exe = FindBrowser()
	}
	if exe == "" {
		return nil, errors.New("no Chrome or Edge found on this computer; install Google Chrome or Microsoft Edge")
	}
	if err := os.MkdirAll(b.DataDir, 0o700); err != nil {
		return nil, fmt.Errorf("making the browser profile folder: %w", err)
	}
	opts := []chromedp.ExecAllocatorOption{
		chromedp.ExecPath(exe),
		chromedp.UserDataDir(b.DataDir),
		chromedp.NoFirstRun,
		chromedp.NoDefaultBrowserCheck,
		chromedp.WindowSize(1280, 900),
		chromedp.Flag("headless", b.Headless),
		// The window may sit behind Connect's while the agent works.
		chromedp.Flag("disable-background-timer-throttling", true),
		chromedp.Flag("disable-backgrounding-occluded-windows", true),
		chromedp.Flag("disable-renderer-backgrounding", true),
	}
	for k, v := range b.Flags {
		opts = append(opts, chromedp.Flag(k, v))
	}
	alloc, allocCancel := chromedp.NewExecAllocator(context.Background(), opts...)
	tab, tabCancel := chromedp.NewContext(alloc)
	// The first Run starts the browser and binds it to the context it is
	// given, so it gets the tab's own; a start that hangs is cut off by
	// cancelling the tab.
	hung := time.AfterFunc(45*time.Second, tabCancel)
	err := chromedp.Run(tab)
	hung.Stop()
	if err != nil {
		tabCancel()
		allocCancel()
		if strings.Contains(err.Error(), "ProcessSingleton") || strings.Contains(err.Error(), "profile") {
			return nil, errors.New("the Connect browser profile is in use; close the other Connect browser window and try again")
		}
		return nil, fmt.Errorf("starting the browser: %w", err)
	}
	b.allocCancel, b.tab, b.tabCancel = allocCancel, tab, tabCancel
	return tab, nil
}

func (b *Browser) closeLocked() {
	// Close the browser gracefully first, so it has written its profile and
	// exited before the folder is touched again.
	if b.tab != nil && b.tab.Err() == nil {
		_ = chromedp.Cancel(b.tab)
	}
	if b.tabCancel != nil {
		b.tabCancel()
	}
	if b.allocCancel != nil {
		b.allocCancel()
	}
	b.tab, b.tabCancel, b.allocCancel = nil, nil, nil
	b.shotW, b.shotH = 0, 0
}

// Close ends the browser.
func (b *Browser) Close() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.closeLocked()
}

// within runs actions on the tab, bounded by d and by ctx (the step).
func (b *Browser) within(ctx context.Context, d time.Duration, actions ...chromedp.Action) error {
	tab, err := b.page()
	if err != nil {
		return err
	}
	run, cancel := context.WithTimeout(tab, d)
	defer cancel()
	stop := context.AfterFunc(ctx, cancel)
	defer stop()
	err = chromedp.Run(run, actions...)
	if err != nil && ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil && tab.Err() != nil {
		return errors.New("the browser window was closed; the next step opens it again")
	}
	return err
}

func (b *Browser) eval(ctx context.Context, js string, out any) error {
	return b.within(ctx, 15*time.Second, chromedp.Evaluate(js, out))
}

// screenshot is the visible part of the page.
func (b *Browser) screenshot(ctx context.Context) (string, error) {
	var raw []byte
	var size []float64
	err := b.within(ctx, 20*time.Second,
		chromedp.Evaluate(`[innerWidth, innerHeight]`, &size),
		chromedp.ActionFunc(func(c context.Context) error {
			var err error
			raw, err = page.CaptureScreenshot().WithFormat(page.CaptureScreenshotFormatPng).Do(c)
			return err
		}))
	if err != nil {
		return "", err
	}
	img, err := decodeShot(raw)
	if err != nil {
		return "", err
	}
	shot, w, h, err := encodeShot(img)
	if err != nil {
		return "", err
	}
	b.mu.Lock()
	b.shotW, b.shotH = w, h
	if len(size) == 2 {
		b.cssW, b.cssH = size[0], size[1]
	}
	b.mu.Unlock()
	return shot, nil
}

// toCSS maps a point in the last screenshot to the page's CSS pixels.
func (b *Browser) toCSS(x, y float64) (float64, float64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.shotW == 0 || b.cssW == 0 {
		return x, y
	}
	return x * b.cssW / float64(b.shotW), y * b.cssH / float64(b.shotH)
}

// target is what a click or type would act on.
type target struct {
	Found    bool    `json:"found"`
	X        float64 `json:"x"`
	Y        float64 `json:"y"`
	Risk     string  `json:"risk"`
	Label    string  `json:"label"`
	Password bool    `json:"password"`
}

// locateJS finds the element by selector, visible text or point, brings it
// into view, keeps a link from opening another tab, and says whether
// clicking it submits a form, picks a file or downloads one.
const locateJS = `((q) => {
  const visible = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const label = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || e.getAttribute('title') || e.placeholder || '').trim().replace(/\s+/g, ' ');
  let el = null;
  if (q.selector) el = document.querySelector(q.selector);
  else if (q.text) {
    const want = q.text.trim().replace(/\s+/g, ' ').toLowerCase();
    const all = [...document.querySelectorAll('a,button,input,select,textarea,label,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[onclick]')].filter(visible);
    el = all.find((e) => label(e).toLowerCase() === want) || all.find((e) => label(e).toLowerCase().includes(want));
    if (!el && document.body) {
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const p = walk.currentNode.parentElement;
        if (p && visible(p) && walk.currentNode.textContent.replace(/\s+/g, ' ').toLowerCase().includes(want)) { el = p; break; }
      }
    }
  } else if (q.point) el = document.elementFromPoint(q.x, q.y);
  if (!el) return { found: false };
  if (!q.point) el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const a = el.closest('a');
  if (a && a.target === '_blank') a.target = '_self';
  const type = (el.getAttribute('type') || '').toLowerCase();
  const button = el.closest('button,input[type=submit],input[type=image]');
  const forLabel = el.closest('label');
  let risk = '';
  if ((el.tagName === 'INPUT' && type === 'file') || (forLabel && forLabel.control && forLabel.control.type === 'file')) risk = 'file';
  else if (a && (a.hasAttribute('download') || /\.(pdf|xlsx?|docx?|zip|rar|7z|csv|xml|exe|msi|dmg)([?#]|$)/i.test(a.href))) risk = 'download';
  else if (button && (button.type === 'submit' || button.type === 'image') && button.form) risk = 'submit';
  return { found: true, x: q.point ? q.x : r.left + r.width / 2, y: q.point ? q.y : r.top + r.height / 2, risk, label: label(el).slice(0, 80), password: type === 'password' };
})`

func (b *Browser) locate(ctx context.Context, args map[string]any) (target, error) {
	q := map[string]any{}
	if s, _ := args["selector"].(string); s != "" {
		q["selector"] = s
	} else if t, _ := args["text"].(string); t != "" {
		q["text"] = t
	} else if x, okx := number(args["x"]); okx {
		y, _ := number(args["y"])
		cx, cy := b.toCSS(x, y)
		q["point"], q["x"], q["y"] = true, cx, cy
	} else {
		return target{}, errors.New("click needs x and y, selector, or text")
	}
	in, _ := json.Marshal(q)
	var t target
	if err := b.eval(ctx, locateJS+"("+string(in)+")", &t); err != nil {
		return target{}, err
	}
	return t, nil
}

func number(v any) (float64, bool) {
	f, ok := v.(float64)
	return f, ok
}

// riskJS is why a key press or an address commits something.
const enterRiskJS = `(() => { const e = document.activeElement; return e && e.tagName !== 'TEXTAREA' && !e.isContentEditable && e.form ? 'submit' : ''; })()`

var downloadURL = func(u string) bool {
	u = strings.ToLower(strings.SplitN(strings.SplitN(u, "#", 2)[0], "?", 2)[0])
	for _, ext := range []string{".pdf", ".xls", ".xlsx", ".doc", ".docx", ".zip", ".rar", ".7z", ".csv", ".xml", ".exe", ".msi", ".dmg"} {
		if strings.HasSuffix(u, ext) {
			return true
		}
	}
	return false
}

// Risk is why a browser step needs the person, as the page shows it.
func (b *Browser) Risk(ctx context.Context, cmd Command) string {
	switch cmd.Action {
	case "click":
		t, err := b.locate(ctx, cmd.Args)
		if err == nil && t.Found {
			return t.Risk
		}
	case "key":
		k, _ := cmd.Args["key"].(string)
		if strings.EqualFold(lastPart(k), "enter") || strings.EqualFold(lastPart(k), "return") {
			var r string
			if b.eval(ctx, enterRiskJS, &r) == nil {
				return r
			}
		}
	case "open_url":
		u, _ := cmd.Args["url"].(string)
		if downloadURL(u) {
			return ReasonDownload
		}
	}
	return ""
}

func lastPart(combo string) string {
	parts := strings.Split(combo, "+")
	return strings.TrimSpace(parts[len(parts)-1])
}

// Run takes one browser step.
func (b *Browser) Run(ctx context.Context, cmd Command) Result {
	r, err := b.run(ctx, cmd)
	if err != nil {
		r.OK, r.Error = false, err.Error()
		return r
	}
	r.OK = true
	// What the page is now, for the agent's next step.
	var loc, title string
	if b.within(ctx, 5*time.Second, chromedp.Location(&loc), chromedp.Title(&title)) == nil {
		r.URL, r.Title = loc, title
	}
	switch cmd.Action {
	case "read_page", "wait":
	default:
		if shot, err := b.screenshot(ctx); err == nil {
			r.Screenshot = shot
		}
	}
	return r
}

func (b *Browser) run(ctx context.Context, cmd Command) (Result, error) {
	a := cmd.Args
	switch cmd.Action {
	case "open_url":
		u, _ := a["url"].(string)
		if !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://") {
			return Result{}, errors.New("open_url needs an http or https address")
		}
		return Result{}, b.within(ctx, 45*time.Second, chromedp.Navigate(u))
	case "screenshot":
		return Result{}, nil
	case "click":
		t, err := b.locate(ctx, a)
		if err != nil {
			return Result{}, err
		}
		if !t.Found {
			return Result{}, errors.New("nothing to click there; take a screenshot or read_page and try again")
		}
		if err := b.within(ctx, 15*time.Second, chromedp.MouseClickXY(t.X, t.Y)); err != nil {
			return Result{}, err
		}
		// Let a navigation the click started begin before the screenshot.
		_ = b.within(ctx, 5*time.Second, chromedp.Sleep(400*time.Millisecond))
		return Result{Text: "Clicked " + t.Label}, nil
	case "type":
		text, _ := a["text"].(string)
		if sel, _ := a["selector"].(string); sel != "" {
			// Focus would wait for a field that never comes; say so at once.
			var found bool
			in, _ := json.Marshal(sel)
			if err := b.eval(ctx, "!!document.querySelector("+string(in)+")", &found); err != nil {
				return Result{}, err
			}
			if !found {
				return Result{}, fmt.Errorf("no field matches %s on this page; use read_page to see the fields", sel)
			}
			if err := b.within(ctx, 15*time.Second, chromedp.Focus(sel, chromedp.ByQuery)); err != nil {
				return Result{}, fmt.Errorf("no field %s: %w", sel, err)
			}
		}
		var focus struct {
			Editable bool `json:"editable"`
			Password bool `json:"password"`
		}
		if err := b.eval(ctx, `(() => { const e = document.activeElement; return { editable: !!e && (e.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(e.tagName)), password: !!e && e.type === 'password' }; })()`, &focus); err != nil {
			return Result{}, err
		}
		if !focus.Editable {
			return Result{}, errors.New("no field has focus; click the field first or pass selector")
		}
		err := b.within(ctx, 30*time.Second, chromedp.ActionFunc(func(c context.Context) error { return input.InsertText(text).Do(c) }))
		return Result{SecretField: focus.Password}, err
	case "key":
		k, _ := a["key"].(string)
		events, err := keyEvents(k)
		if err != nil {
			return Result{}, err
		}
		return Result{}, b.within(ctx, 15*time.Second, chromedp.ActionFunc(func(c context.Context) error {
			for _, ev := range events {
				if err := ev.Do(c); err != nil {
					return err
				}
			}
			return nil
		}), chromedp.Sleep(400*time.Millisecond)) // as after a click: a submit starts loading
	case "scroll":
		amount, ok := number(a["amount"])
		if !ok || amount <= 0 {
			amount = 600
		}
		if d, _ := a["direction"].(string); d == "up" {
			amount = -amount
		}
		b.mu.Lock()
		cx, cy := b.cssW/2, b.cssH/2
		b.mu.Unlock()
		if cx == 0 {
			cx, cy = 400, 300
		}
		return Result{}, b.within(ctx, 15*time.Second, chromedp.ActionFunc(func(c context.Context) error {
			return input.DispatchMouseEvent(input.MouseWheel, cx, cy).WithDeltaX(0).WithDeltaY(amount).Do(c)
		}), chromedp.Sleep(300*time.Millisecond))
	case "read_page":
		var text string
		if err := b.eval(ctx, readPageJS, &text); err != nil {
			return Result{}, err
		}
		return Result{Text: text}, nil
	case "wait":
		ms, ok := number(a["ms"])
		if !ok || ms <= 0 {
			ms = 1000
		}
		t := time.NewTimer(time.Duration(min(ms, 10000)) * time.Millisecond)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return Result{}, ctx.Err()
		case <-t.C:
			return Result{}, nil
		}
	}
	return Result{}, fmt.Errorf("unknown browser action %q", cmd.Action)
}

// readPageJS is the page as text: what it says, its fields and their
// values (never a password's), its buttons and its links.
const readPageJS = `(() => {
  const visible = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const clean = (s) => (s || '').trim().replace(/\s+/g, ' ');
  const selector = (e) => e.id ? '#' + CSS.escape(e.id) : e.name ? e.tagName.toLowerCase() + '[name="' + e.name + '"]' : '';
  const fields = [...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(visible).slice(0, 80).map((e) => {
    const lab = clean((e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('aria-label') || e.placeholder || e.name || e.id);
    const t = (e.type || e.tagName).toLowerCase();
    let v = t === 'password' ? (e.value ? '(filled)' : '') : e.tagName === 'SELECT' ? clean(e.selectedOptions[0] && e.selectedOptions[0].text) : (t === 'checkbox' || t === 'radio') ? (e.checked ? 'checked' : 'unchecked') : e.value;
    const s = selector(e);
    return '- [' + t + '] ' + lab + (s ? ' (' + s + ')' : '') + ' = ' + String(v || '').slice(0, 120);
  });
  const buttons = [...document.querySelectorAll('button,input[type=submit],input[type=button],[role=button]')].filter(visible).slice(0, 60).map((e) => '- ' + clean(e.innerText || e.value || e.getAttribute('aria-label')).slice(0, 80));
  const links = [...document.querySelectorAll('a[href]')].filter(visible).slice(0, 80).map((a) => '- ' + clean(a.innerText).slice(0, 80) + ' → ' + a.href);
  const body = document.body ? document.body.innerText : '';
  return ('Text:\n' + body.slice(0, 15000) + '\n\nForm fields:\n' + fields.join('\n') + '\n\nButtons:\n' + buttons.join('\n') + '\n\nLinks:\n' + links.join('\n')).slice(0, 30000);
})()`

var namedKeys = map[string]string{
	"enter": kb.Enter, "return": kb.Enter, "tab": kb.Tab, "escape": kb.Escape, "esc": kb.Escape,
	"backspace": kb.Backspace, "delete": kb.Delete, "del": kb.Delete, "space": " ",
	"arrowup": kb.ArrowUp, "up": kb.ArrowUp, "arrowdown": kb.ArrowDown, "down": kb.ArrowDown,
	"arrowleft": kb.ArrowLeft, "left": kb.ArrowLeft, "arrowright": kb.ArrowRight, "right": kb.ArrowRight,
	"home": kb.Home, "end": kb.End, "pageup": kb.PageUp, "pagedown": kb.PageDown,
}

// editCommands are what a shortcut does in an editable field; Chrome runs
// them only when the key event names them.
var editCommands = map[string]string{"a": "selectAll", "c": "copy", "v": "paste", "x": "cut", "z": "undo"}

// keyEvents is a combo such as Enter, shift+Tab or ctrl+a as key events.
func keyEvents(combo string) ([]*input.DispatchKeyEventParams, error) {
	parts := strings.Split(combo, "+")
	name := strings.TrimSpace(parts[len(parts)-1])
	var mods input.Modifier
	shortcut := false
	for _, m := range parts[:len(parts)-1] {
		switch strings.ToLower(strings.TrimSpace(m)) {
		case "ctrl", "control":
			mods |= input.ModifierCtrl
			shortcut = true
		case "cmd", "meta", "command", "win":
			mods |= input.ModifierMeta
			shortcut = true
		case "alt", "option":
			mods |= input.ModifierAlt
		case "shift":
			mods |= input.ModifierShift
		default:
			return nil, fmt.Errorf("unknown modifier %q in %q", m, combo)
		}
	}
	key, ok := namedKeys[strings.ToLower(name)]
	if !ok {
		if utf8.RuneCountInString(name) != 1 {
			return nil, fmt.Errorf("unknown key %q", name)
		}
		key = name
		if shortcut {
			key = strings.ToLower(key)
		}
	}
	r, _ := utf8.DecodeRuneInString(key)
	var out []*input.DispatchKeyEventParams
	for _, ev := range kb.Encode(r) {
		ev.Modifiers |= mods
		if shortcut {
			// A shortcut types nothing.
			if ev.Type == input.KeyChar {
				continue
			}
			ev.Text, ev.UnmodifiedText = "", ""
			if c, ok := editCommands[key]; ok && ev.Type != input.KeyUp {
				ev.Commands = []string{c}
			}
		}
		out = append(out, ev)
	}
	return out, nil
}
