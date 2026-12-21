package computeruse

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/yetone/magpie/internal/testenv"
)

func TestMain(m *testing.M) { testenv.Main(m) }

// fakeEbox is Ebox's device API as routes-devices.ts serves it: the
// envelope, the Device authorization and the status codes.
type fakeEbox struct {
	t     *testing.T
	token string

	mu       sync.Mutex
	commands []Command
	results  map[string]Result
	stops    []string
	claims   []map[string]string
	auth     []string
	got      chan string
}

func newFakeEbox(t *testing.T) (*fakeEbox, *httptest.Server) {
	f := &fakeEbox{t: t, token: "device-token-1", results: map[string]Result{}, got: make(chan string, 16)}
	srv := httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(srv.Close)
	return f, srv
}

func (f *fakeEbox) reply(w http.ResponseWriter, status int, data any, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"success": status == 200, "data": data, "message": msg})
}

func (f *fakeEbox) serve(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/ebox-api")
	if path == "/devices/claim" {
		var in map[string]string
		_ = json.NewDecoder(r.Body).Decode(&in)
		f.mu.Lock()
		f.claims = append(f.claims, in)
		f.mu.Unlock()
		if in["code"] != "ABCD2345" {
			f.reply(w, 400, nil, "the code is wrong, used, or expired")
			return
		}
		f.reply(w, 200, map[string]any{"token": f.token, "device": map[string]string{"id": "d1", "name": in["name"]}}, "")
		return
	}
	f.mu.Lock()
	f.auth = append(f.auth, r.Header.Get("Authorization"))
	f.mu.Unlock()
	if r.Header.Get("Authorization") != "Device "+f.token {
		f.reply(w, 401, nil, "device not paired")
		return
	}
	switch {
	case path == "/devices/next":
		f.mu.Lock()
		var next *Command
		if len(f.commands) > 0 {
			next = &f.commands[0]
			f.commands = f.commands[1:]
		}
		f.mu.Unlock()
		if next == nil {
			// The server's empty wait, shortened.
			time.Sleep(20 * time.Millisecond)
		}
		f.reply(w, 200, next, "")
	case strings.HasPrefix(path, "/devices/results/"):
		var res Result
		_ = json.NewDecoder(r.Body).Decode(&res)
		id := strings.TrimPrefix(path, "/devices/results/")
		f.mu.Lock()
		f.results[id] = res
		f.mu.Unlock()
		f.reply(w, 200, nil, "")
		f.got <- id
	case path == "/devices/self/stop":
		var in map[string]string
		_ = json.NewDecoder(r.Body).Decode(&in)
		f.mu.Lock()
		f.stops = append(f.stops, in["thread_id"])
		f.mu.Unlock()
		f.reply(w, 200, map[string]int{"stopped": 1}, "")
	case path == "/devices/heartbeat":
		f.reply(w, 200, map[string]string{"id": "d1", "name": "Renamed"}, "")
	case path == "/devices/self" && r.Method == "DELETE":
		f.reply(w, 200, nil, "")
	default:
		f.reply(w, 404, nil, "not found")
	}
}

func (f *fakeEbox) queue(c Command) {
	f.mu.Lock()
	f.commands = append(f.commands, c)
	f.mu.Unlock()
}

func (f *fakeEbox) result(t *testing.T, id string) Result {
	t.Helper()
	select {
	case got := <-f.got:
		require.Equal(t, id, got)
	case <-time.After(10 * time.Second):
		t.Fatalf("no result for %s", id)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.results[id]
}

type memStore struct {
	mu    sync.Mutex
	token string
}

func (m *memStore) Load(context.Context) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.token, nil
}
func (m *memStore) Save(_ context.Context, t string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.token = t
	return nil
}
func (m *memStore) Clear(context.Context) error { return m.Save(context.Background(), "") }

// fakeExec records the steps it ran; risk names a reason by action.
type fakeExec struct {
	mu    sync.Mutex
	ran   []Command
	risk  map[string]string
	block chan struct{} // when set, Run waits on it or the step's end
}

func (e *fakeExec) Run(ctx context.Context, cmd Command) Result {
	e.mu.Lock()
	e.ran = append(e.ran, cmd)
	block := e.block
	e.mu.Unlock()
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return Result{Error: ctx.Err().Error()}
		}
	}
	return Result{OK: true, Text: "ran " + cmd.Action, SecretField: cmd.Action == "type" && cmd.Args["selector"] == "#hidden-password"}
}
func (e *fakeExec) Risk(_ context.Context, cmd Command) string { return e.risk[cmd.Action] }
func (e *fakeExec) Preview(context.Context, Command) string    { return "cHJldmlldw==" }
func (e *fakeExec) count() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return len(e.ran)
}

func newService(base string, exec Executor, store TokenStore) *Service {
	return &Service{Client: &Client{Base: base}, Store: store, Exec: exec, Gate: &Gate{Timeout: time.Minute}}
}

func TestClientSpeaksEboxDeviceProtocol(t *testing.T) {
	f, srv := newFakeEbox(t)
	c := &Client{Base: srv.URL + "/ebox-api"}
	ctx := context.Background()

	_, _, err := c.Claim(ctx, "WRONG123", "pc", "linux/amd64")
	assert.EqualError(t, err, "the code is wrong, used, or expired")
	token, name, err := c.Claim(ctx, "ABCD2345", "pc", "linux/amd64")
	require.NoError(t, err)
	assert.Equal(t, "device-token-1", token)
	assert.Equal(t, "pc", name)
	assert.Equal(t, map[string]string{"code": "ABCD2345", "name": "pc", "platform": "linux/amd64"}, f.claims[1])

	// An empty wait is nil; a queued command arrives whole.
	cmd, err := c.Next(ctx, token)
	require.NoError(t, err)
	assert.Nil(t, cmd)
	f.queue(Command{ID: "c1", ThreadID: "t1", Action: "open_url", Args: map[string]any{"url": "https://dichvucong.gov.vn/"}, Confirm: true})
	cmd, err = c.Next(ctx, token)
	require.NoError(t, err)
	require.NotNil(t, cmd)
	assert.Equal(t, Command{ID: "c1", ThreadID: "t1", Action: "open_url", Args: map[string]any{"url": "https://dichvucong.gov.vn/"}, Confirm: true}, *cmd)

	require.NoError(t, c.Send(ctx, token, "c1", Result{OK: true, Title: "Cổng dịch vụ công"}))
	assert.Equal(t, Result{OK: true, Title: "Cổng dịch vụ công"}, f.results["c1"])
	assert.Equal(t, "Device device-token-1", f.auth[0])

	// A revoked token is ErrUnpaired, not a network error to retry.
	_, err = c.Next(ctx, "revoked")
	assert.ErrorIs(t, err, ErrUnpaired)
	name, err = c.Heartbeat(ctx, token)
	require.NoError(t, err)
	assert.Equal(t, "Renamed", name)
}

func TestLoopRunsPairedCommandsAndForgetsARevokedToken(t *testing.T) {
	f, srv := newFakeEbox(t)
	exec := &fakeExec{}
	store := &memStore{}
	s := newService(srv.URL+"/ebox-api", exec, store)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.Start(ctx)

	// Unpaired, it waits without asking Ebox for commands.
	time.Sleep(50 * time.Millisecond)
	f.mu.Lock()
	assert.Empty(t, f.auth)
	f.mu.Unlock()

	require.NoError(t, s.Pair(ctx, "ABCD2345"))
	assert.Equal(t, "device-token-1", store.token)
	f.queue(Command{ID: "c1", ThreadID: "t1", Action: "read_page", Args: map[string]any{}})
	assert.Equal(t, Result{OK: true, Text: "ran read_page"}, f.result(t, "c1"))
	assert.True(t, s.Snapshot(ctx).Online)

	// Ebox revoked it: the token is forgotten and the loop goes quiet.
	f.mu.Lock()
	f.token = "another"
	f.mu.Unlock()
	require.Eventually(t, func() bool { return !s.Snapshot(ctx).Paired }, 5*time.Second, 10*time.Millisecond)
	assert.Equal(t, "", store.token)
}

func TestDispatchRefusesUnknownActionsAndStopEndsTheRunningStep(t *testing.T) {
	f, srv := newFakeEbox(t)
	exec := &fakeExec{block: make(chan struct{})}
	s := newService(srv.URL+"/ebox-api", exec, &memStore{token: "device-token-1"})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.Start(ctx)

	f.queue(Command{ID: "bad", ThreadID: "t1", Action: "format_disk"})
	assert.Equal(t, Result{Error: `unknown action "format_disk"`}, f.result(t, "bad"))
	assert.Zero(t, exec.count())

	f.queue(Command{ID: "slow", ThreadID: "t1", Action: "wait", Args: map[string]any{"ms": 5000.0}})
	require.Eventually(t, func() bool { return exec.count() == 1 }, 5*time.Second, 10*time.Millisecond)
	// Ebox's Stop arrives as a control command while the step runs.
	f.queue(Command{ID: "ctl", ThreadID: "t1", Action: "stop"})
	r := f.result(t, "slow")
	assert.True(t, r.Stopped)
	assert.False(t, r.OK)
	// The control command itself is never answered.
	f.mu.Lock()
	_, answered := f.results["ctl"]
	f.mu.Unlock()
	assert.False(t, answered)

	// A step of the thread sent after the Stop runs again.
	close(exec.block)
	f.queue(Command{ID: "later", ThreadID: "t1", Action: "read_page"})
	assert.True(t, f.result(t, "later").OK)
}

func TestStopButtonTellsEboxAndDeniesTheWaitingPrompt(t *testing.T) {
	f, srv := newFakeEbox(t)
	exec := &fakeExec{}
	s := newService(srv.URL+"/ebox-api", exec, &memStore{token: "device-token-1"})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.Start(ctx)

	f.queue(Command{ID: "pay", ThreadID: "t9", Action: "click", Args: map[string]any{"text": "Thanh toán"}, Confirm: true})
	require.Eventually(t, func() bool { return s.Gate.Pending() != nil }, 5*time.Second, 10*time.Millisecond)
	s.Stop(ctx)
	r := f.result(t, "pay")
	assert.True(t, r.Stopped || r.Denied, "%+v", r)
	assert.Zero(t, exec.count())
	f.mu.Lock()
	assert.Equal(t, []string{"t9"}, f.stops)
	f.mu.Unlock()
}

func TestConfirmationGate(t *testing.T) {
	exec := &fakeExec{risk: map[string]string{"key": ReasonSubmit}}
	s := newService("http://unused", exec, &memStore{})
	ctx := context.Background()
	answer := func(d Decision) {
		go func() {
			require.Eventually(t, func() bool { return s.Gate.Pending() != nil }, 5*time.Second, time.Millisecond)
			p := s.Gate.Pending()
			assert.True(t, s.Gate.Answer(p.ID, d))
		}()
	}

	// Steps that commit nothing run without asking.
	assert.True(t, s.Execute(ctx, Command{ID: "1", ThreadID: "a", Action: "read_page"}).OK)

	// Denied: the step never runs.
	answer(Deny)
	r := s.Execute(ctx, Command{ID: "2", ThreadID: "a", Action: "click", Args: map[string]any{"text": "Nộp"}, Confirm: true})
	assert.Equal(t, Result{Denied: true, Error: "The person denied this step on their computer."}, r)
	assert.Equal(t, 1, exec.count())

	// The computer's own risk (Enter in a form) asks too; Allow once runs it once.
	answer(AllowOnce)
	assert.True(t, s.Execute(ctx, Command{ID: "3", ThreadID: "a", Action: "key", Args: map[string]any{"key": "Enter"}}).OK)
	answer(AllowTask)
	assert.True(t, s.Execute(ctx, Command{ID: "4", ThreadID: "a", Action: "key", Args: map[string]any{"key": "Enter"}}).OK)
	// Allowed for the task: the next risky step of it runs without a prompt...
	assert.True(t, s.Execute(ctx, Command{ID: "5", ThreadID: "a", Action: "click", Confirm: true}).OK)
	// ...but another task still asks, and no answer in time is a denial.
	s.Gate.Timeout = 30 * time.Millisecond
	r = s.Execute(ctx, Command{ID: "6", ThreadID: "b", Action: "desktop_screenshot"})
	assert.True(t, r.Denied)
	assert.Equal(t, 4, exec.count())
	// A Stop for the task takes back its allowance.
	s.stopThread("a")
	r = s.Execute(ctx, Command{ID: "7", ThreadID: "a", Action: "click", Confirm: true})
	assert.True(t, r.Denied)
}

func TestPromptAndLogMaskTypedSecrets(t *testing.T) {
	exec := &fakeExec{}
	s := newService("http://unused", exec, &memStore{})
	ctx := context.Background()
	go func() {
		require.Eventually(t, func() bool { return s.Gate.Pending() != nil }, 5*time.Second, time.Millisecond)
		p := s.Gate.Pending()
		assert.NotContains(t, p.Summary, "hunter2")
		assert.Contains(t, p.Summary, "text="+Mask)
		assert.Equal(t, "Đăng nhập cổng thuế", p.Step)
		assert.Equal(t, "cHJldmlldw==", p.Screenshot)
		s.Gate.Answer(p.ID, AllowOnce)
	}()
	s.Execute(ctx, Command{ID: "1", ThreadID: "a", Action: "type", Confirm: true, Args: map[string]any{"text": "hunter2", "secret": true, "step": "Đăng nhập cổng thuế"}})
	// The page said the field was a password, though nothing marked it.
	s.Execute(ctx, Command{ID: "2", ThreadID: "a", Action: "type", Args: map[string]any{"text": "s3cret", "selector": "#hidden-password"}})
	s.Execute(ctx, Command{ID: "3", ThreadID: "a", Action: "type", Args: map[string]any{"text": "Nguyễn Văn A", "selector": "#name"}})
	log := s.Snapshot(ctx).Log
	require.Len(t, log, 3)
	assert.Equal(t, []any{Mask, Mask, "Nguyễn Văn A"}, []any{log[0].Args["text"], log[1].Args["text"], log[2].Args["text"]})
	// The command itself keeps the real text for the computer to type.
	assert.Equal(t, "hunter2", exec.ran[0].Args["text"])

	assert.Equal(t, Mask, MaskArgs("desktop_type", map[string]any{"text": "1234", "selector": "#otp"})["text"])
	assert.Equal(t, "x", MaskArgs("click", map[string]any{"text": "x", "secret": true})["text"])
}

func TestPairCode(t *testing.T) {
	for link, want := range map[string]string{
		"magpie://pair?code=abcd-2345":   "ABCD2345",
		"MAGPIE://pair?code=ABCD2345":    "ABCD2345",
		"magpie://import?code=ABCD2345":  "",
		"magpie://pair?code=ABCD0345":    "", // 0 is not in Ebox's alphabet
		"magpie://pair?code=ABCD234":     "",
		"https://pair?code=ABCD2345":     "",
		"magpie://pair?code=ABCD2345&x=": "ABCD2345",
	} {
		assert.Equal(t, want, PairCode(link), link)
	}
}

func TestKeyCombos(t *testing.T) {
	events, err := keyEvents("ctrl+a")
	require.NoError(t, err)
	require.Len(t, events, 2) // down and up, no typed character
	assert.Equal(t, []string{"selectAll"}, events[0].Commands)
	events, err = keyEvents("Enter")
	require.NoError(t, err)
	assert.Len(t, events, 3) // Enter types a "\r", which submits
	_, err = keyEvents("hyper+q")
	assert.Error(t, err)
	c, err := parseCombo("shift+Up")
	require.NoError(t, err)
	assert.Equal(t, keyCombo{Key: "arrowup", Shift: true}, c)
}

// Results reach Ebox even when its first answer fails.
func TestSendRetries(t *testing.T) {
	var calls int
	var mu sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		mu.Lock()
		calls++
		n := calls
		mu.Unlock()
		if n == 1 {
			w.WriteHeader(502)
			return
		}
		_, _ = w.Write([]byte(`{"success":true}`))
	}))
	defer srv.Close()
	s := newService(srv.URL, &fakeExec{}, &memStore{token: "t"})
	s.token = "t"
	s.send("c1", Result{OK: true})
	mu.Lock()
	defer mu.Unlock()
	assert.Equal(t, 2, calls)
}
