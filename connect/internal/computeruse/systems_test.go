package computeruse

import (
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// answerSystem waits for the prompt that asks for a system, then answers it.
func answerSystem(t *testing.T, s *Service, d Decision) <-chan Prompt {
	t.Helper()
	asked := make(chan Prompt, 1)
	go func() {
		for range 5000 {
			if p := s.Gate.Pending(); p != nil {
				s.Gate.Answer(p.ID, d)
				asked <- *p
				return
			}
			time.Sleep(time.Millisecond)
		}
	}()
	return asked
}

func ask(url string) Command {
	return Command{ID: "allow", ThreadID: "system", Action: actionAllowSystem, Args: map[string]any{"url": url, "name": "Kingdee"}}
}

func request(url string) Command {
	return Command{ID: "read", ThreadID: "system", Action: actionSystemRequest, Args: map[string]any{
		"url": url, "method": "POST", "headers": map[string]any{"Cookie": "a=1"}, "body": `{"q":1}`,
	}}
}

func TestSystemIsReadOnlyAtTheAddressThePersonAllowed(t *testing.T) {
	erp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		http.SetCookie(w, &http.Cookie{Name: "session", Value: "s1"})
		w.WriteHeader(201)
		_, _ = w.Write([]byte(r.Method + " " + r.URL.Path + " " + r.Header.Get("Cookie") + " " + string(body)))
	}))
	defer erp.Close()
	var strayed atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { strayed.Add(1) }))
	defer other.Close()

	s := newService("http://unused", &fakeExec{}, &memStore{})
	s.Systems = &Systems{Path: filepath.Join(t.TempDir(), "systems.json")}
	ctx := context.Background()

	assert.Equal(t, codeNotAllowed, s.requestSystem(ctx, request(erp.URL+"/K3Cloud")).Code)

	answerSystem(t, s, Deny)
	assert.True(t, s.Execute(ctx, ask(erp.URL+"/K3Cloud")).Denied)
	assert.Equal(t, codeNotAllowed, s.requestSystem(ctx, request(erp.URL+"/K3Cloud")).Code)

	asked := answerSystem(t, s, AllowTask)
	require.True(t, s.Execute(ctx, ask(erp.URL+"/K3Cloud")).OK)
	p := <-asked
	assert.Equal(t, []string{erp.URL, "Kingdee", ReasonSystem}, []string{p.Summary, p.Step, p.Reason})

	// Allowed once, it is not asked again: nobody answers this one.
	s.Gate.Timeout = time.Millisecond
	assert.True(t, s.Execute(ctx, ask(erp.URL+"/other/page")).OK)

	r := s.requestSystem(ctx, request(erp.URL+"/K3Cloud"))
	require.True(t, r.OK, r.Error)
	body, err := base64.StdEncoding.DecodeString(r.Body)
	require.NoError(t, err)
	assert.Equal(t, `POST /K3Cloud a=1 {"q":1}`, string(body))
	assert.Equal(t, 201, r.Status)
	assert.Equal(t, []string{"session=s1"}, r.Cookies)

	// The same machine on another port is another system.
	assert.Equal(t, codeNotAllowed, s.requestSystem(ctx, request(other.URL)).Code)
	assert.Zero(t, strayed.Load())

	list := s.Snapshot(ctx).Systems
	require.Len(t, list, 1)
	assert.False(t, list[0].Used.IsZero())

	require.NoError(t, s.Systems.Forget(erp.URL))
	assert.Equal(t, codeNotAllowed, s.requestSystem(ctx, request(erp.URL)).Code)
}

func TestSystemRedirectIsNotFollowed(t *testing.T) {
	var strayed atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { strayed.Add(1) }))
	defer other.Close()
	erp := httptest.NewServer(http.RedirectHandler(other.URL, http.StatusFound))
	defer erp.Close()
	s := newService("http://unused", &fakeExec{}, &memStore{})
	s.Systems = &Systems{Path: filepath.Join(t.TempDir(), "systems.json")}
	require.NoError(t, s.Systems.add(System{Origin: erp.URL}))
	assert.Equal(t, http.StatusFound, s.requestSystem(context.Background(), request(erp.URL)).Status)
	assert.Zero(t, strayed.Load())
}

func TestSystemWithItsOwnCertificateIsHeldToIt(t *testing.T) {
	erp := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) }))
	defer erp.Close()
	s := newService("http://unused", &fakeExec{}, &memStore{})
	s.Systems = &Systems{Path: filepath.Join(t.TempDir(), "systems.json")}
	ctx := context.Background()

	asked := answerSystem(t, s, AllowOnce)
	require.True(t, s.Execute(ctx, ask(erp.URL)).OK)
	assert.Equal(t, ReasonSystemCert, (<-asked).Reason)
	assert.True(t, s.requestSystem(ctx, request(erp.URL)).OK)

	// Another certificate at the address is refused, and allowing it asks again.
	require.NoError(t, s.Systems.add(System{Origin: erp.URL, Cert: "0000"}))
	assert.Equal(t, codeCertificate, s.requestSystem(ctx, request(erp.URL)).Code)
	s.Gate.Timeout = time.Millisecond
	assert.True(t, s.Execute(ctx, ask(erp.URL)).Denied)
}

func TestDamagedSystemListAllowsNothing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "systems.json")
	require.NoError(t, os.WriteFile(path, []byte(`[{"origin":`), 0o600))
	s := newService("http://unused", &fakeExec{}, &memStore{})
	s.Systems = &Systems{Path: path}
	assert.Equal(t, codeNotAllowed, s.requestSystem(context.Background(), request("http://127.0.0.1:1")).Code)
	assert.Error(t, s.Systems.add(System{Origin: "http://127.0.0.1:1"}))
	kept, err := os.ReadFile(path)
	require.NoError(t, err)
	assert.Equal(t, `[{"origin":`, string(kept))
}

// A step the person is still thinking about does not hold up a reading, and
// unpairing takes every permission back.
func TestSystemRequestPassesAWaitingStep(t *testing.T) {
	erp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) }))
	defer erp.Close()
	f, srv := newFakeEbox(t)
	s := newService(srv.URL+"/ebox-api", &fakeExec{}, &memStore{token: "device-token-1"})
	s.Systems = &Systems{Path: filepath.Join(t.TempDir(), "systems.json")}
	require.NoError(t, s.Systems.add(System{Origin: erp.URL}))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.Start(ctx)

	f.queue(Command{ID: "pay", ThreadID: "t1", Action: "click", Confirm: true})
	require.Eventually(t, func() bool { return s.Gate.Pending() != nil }, 5*time.Second, 10*time.Millisecond)
	f.queue(request(erp.URL))
	assert.True(t, f.result(t, "read").OK)
	assert.NotNil(t, s.Gate.Pending())

	require.NoError(t, s.Unpair(ctx))
	require.Eventually(t, func() bool { return s.Gate.Pending() == nil }, 5*time.Second, 10*time.Millisecond)
	assert.Empty(t, s.Snapshot(ctx).Systems)
}

func TestSystemURL(t *testing.T) {
	for raw, want := range map[string]string{
		"https://ERP.local:443/K3Cloud": "https://erp.local",
		"http://192.168.1.9:8080/x?y=1": "http://192.168.1.9:8080",
		"http://[fd00::1]/x":            "http://[fd00::1]",
		"http://user:pw@erp.local":      "",
		"file:///etc/passwd":            "",
		"erp.local":                     "",
	} {
		_, origin, ok := systemURL(raw)
		assert.Equal(t, want, origin, raw)
		assert.Equal(t, want != "", ok, raw)
	}
}
