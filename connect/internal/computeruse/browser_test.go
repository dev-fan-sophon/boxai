package computeruse

import (
	"context"
	"encoding/base64"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A portal page in the shape HR staff meet: labelled fields, a password, a
// form that submits, a plain button and a download link.
const portalPage = `<!doctype html><html><head><meta charset="utf-8"><title>Cổng thử</title></head><body style="margin:0;font:16px sans-serif">
<form action="/submitted" method="get" style="padding:20px">
<label for="name">Họ và tên</label> <input id="name" name="name">
<label for="pw">Mật khẩu</label> <input id="pw" type="password" name="pw">
<button type="submit">Nộp hồ sơ</button>
</form>
<button id="hello" type="button" style="margin:20px;width:160px;height:60px">Chào</button>
<div id="out">none</div>
<a href="/files/report.pdf">Tải báo cáo</a>
<div style="height:3000px"></div>
<script>let n = 0; document.getElementById('hello').onclick = () => { document.getElementById('out').textContent = 'clicked ' + (++n) + ' ' + document.getElementById('name').value; };</script>
</body></html>`

// chrome is the browser for a test, CHROME_PATH or an installed one; the
// test is skipped without either.
func chrome(t *testing.T) string {
	if p := os.Getenv("CHROME_PATH"); p != "" {
		return p
	}
	p := FindBrowser()
	if p == "" {
		t.Skip("no Chrome or Edge on this machine (set CHROME_PATH)")
	}
	return p
}

func TestBrowserActionsOnARealPage(t *testing.T) {
	exe := chrome(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if r.URL.Path == "/submitted" {
			_, _ = w.Write([]byte(`<!doctype html><title>Đã nộp</title><p>Received ` + r.URL.Query().Get("name") + `</p>`))
			return
		}
		_, _ = w.Write([]byte(portalPage))
	}))
	defer srv.Close()
	b := &Browser{ExecPath: exe, DataDir: t.TempDir(), Headless: true}
	defer b.Close()
	ctx := context.Background()
	run := func(action string, args map[string]any) Result {
		t.Helper()
		r := b.Run(ctx, Command{ID: action, ThreadID: "t", Action: action, Args: args})
		require.True(t, r.OK, "%s: %s", action, r.Error)
		return r
	}

	r := run("open_url", map[string]any{"url": srv.URL + "/"})
	assert.Equal(t, "Cổng thử", r.Title)
	shot, err := base64.StdEncoding.DecodeString(r.Screenshot)
	require.NoError(t, err)
	img, err := png.Decode(strings.NewReader(string(shot)))
	require.NoError(t, err)
	assert.Greater(t, img.Bounds().Dx(), 100)

	r = run("type", map[string]any{"selector": "#name", "text": "Nguyễn Văn A"})
	assert.False(t, r.SecretField)
	run("click", map[string]any{"text": "Chào"})
	r = run("read_page", map[string]any{})
	assert.Contains(t, r.Text, "clicked 1 Nguyễn Văn A")
	assert.Contains(t, r.Text, "Họ và tên (#name) = Nguyễn Văn A")
	assert.Contains(t, r.Text, "Tải báo cáo → "+srv.URL+"/files/report.pdf")
	assert.Empty(t, r.Screenshot, "read_page sends text only")

	// A click at a point of the last screenshot lands on what it shows there.
	var at target
	require.NoError(t, b.eval(ctx, locateJS+`({"selector":"#hello"})`, &at))
	run("screenshot", map[string]any{})
	b.mu.Lock()
	sx, sy := at.X*float64(b.shotW)/b.cssW, at.Y*float64(b.shotH)/b.cssH
	b.mu.Unlock()
	run("click", map[string]any{"x": sx, "y": sy})
	assert.Contains(t, run("read_page", nil).Text, "clicked 2")

	// The password field is reported, so the record masks what was typed.
	assert.True(t, run("type", map[string]any{"selector": "#pw", "text": "hunter2"}).SecretField)
	assert.NotContains(t, run("read_page", nil).Text, "hunter2")

	// What only the page shows: a submit button, a download, Enter in a form.
	assert.Equal(t, ReasonSubmit, b.Risk(ctx, Command{Action: "click", Args: map[string]any{"text": "Nộp hồ sơ"}}))
	assert.Equal(t, ReasonDownload, b.Risk(ctx, Command{Action: "click", Args: map[string]any{"text": "Tải báo cáo"}}))
	assert.Equal(t, "", b.Risk(ctx, Command{Action: "click", Args: map[string]any{"text": "Chào"}}))
	run("click", map[string]any{"selector": "#name"})
	assert.Equal(t, ReasonSubmit, b.Risk(ctx, Command{Action: "key", Args: map[string]any{"key": "Enter"}}))

	// ctrl+a selects the field's text, so typing replaces it.
	run("key", map[string]any{"key": "ctrl+a"})
	run("type", map[string]any{"text": "Trần B"})
	assert.Contains(t, run("read_page", nil).Text, "(#name) = Trần B")
	run("scroll", map[string]any{"direction": "down", "amount": 400.0})

	r = run("key", map[string]any{"key": "Enter"})
	assert.Contains(t, r.URL, "/submitted?name=Tr")
	assert.Contains(t, run("read_page", nil).Text, "Received Trần B")

	r = b.Run(ctx, Command{Action: "click", Args: map[string]any{"text": "no such button"}})
	assert.False(t, r.OK)
	assert.Contains(t, r.Error, "nothing to click")
}
