package computeruse

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/yetone/magpie/internal/appdir"
	"github.com/yetone/magpie/internal/boxai"
)

// vaultStore keeps the device token in auth.json, beside the BoxAI session.
type vaultStore struct{}

func (vaultStore) Load(ctx context.Context) (string, error) { return boxai.DeviceToken(ctx) }
func (vaultStore) Save(ctx context.Context, t string) error { return boxai.SetDeviceToken(ctx, t) }
func (vaultStore) Clear(ctx context.Context) error          { return boxai.ClearDeviceToken(ctx) }

var (
	defaultOnce    sync.Once
	defaultService *Service
	defaultMachine *Machine
)

// Default is Connect's one service, talking to Ebox on BoxAI's site, with
// its browser profile in Connect's own folder.
func Default() *Service {
	defaultOnce.Do(func() {
		defaultMachine = &Machine{
			Browser: &Browser{DataDir: filepath.Join(appdir.Config(), "computer-browser")},
			Desktop: &Desktop{},
		}
		defaultService = &Service{
			Client: &Client{Base: boxai.Origin + "/ebox-api", HTTP: &http.Client{}},
			Store:  vaultStore{},
			Exec:   defaultMachine,
			Gate:   &Gate{},

			Systems: &Systems{Path: filepath.Join(appdir.Config(), "computer-systems.json")},
		}
		// Signing out of BoxAI unpairs this computer first, while the
		// token can still revoke itself in Ebox.
		boxai.BeforeLogout = func(ctx context.Context) {
			ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			_ = defaultService.Unpair(ctx)
		}
	})
	return defaultService
}

// Start runs Connect's service in the background; onAsk brings the window
// forward when the person must answer a prompt.
func Start(onAsk func()) {
	startOnce.Do(func() {
		s := Default()
		s.Gate.mu.Lock()
		s.Gate.OnAsk = onAsk
		s.Gate.mu.Unlock()
		s.Start(context.Background())
	})
}

var startOnce sync.Once

// PairCode is the code in a magpie://pair?code=… link, or "" for any other link.
func PairCode(link string) string {
	u, err := url.Parse(link)
	if err != nil || !strings.EqualFold(u.Scheme, "magpie") || !strings.EqualFold(u.Host+u.Opaque, "pair") {
		return ""
	}
	code := strings.ToUpper(strings.NewReplacer(" ", "", "-", "").Replace(u.Query().Get("code")))
	if len(code) != 8 || strings.Trim(code, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789") != "" {
		return ""
	}
	return code
}

func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// StateView is State with what the system allows, for the Account tab.
type StateView struct {
	State
	Browser     bool        `json:"browser"`
	Permissions Permissions `json:"permissions"`
}

// Handler serves /api/computer/* for the Account tab. It runs behind
// boxai.Guard: the BoxAI sign-in and the UI token are checked there.
func Handler(s *Service) http.Handler {
	mux := http.NewServeMux()
	state := func(w http.ResponseWriter, r *http.Request) {
		respond(w, 200, StateView{State: s.Snapshot(r.Context()), Browser: FindBrowser() != "", Permissions: CurrentPermissions()})
	}
	mux.HandleFunc("GET /api/computer/state", state)
	mux.HandleFunc("POST /api/computer/refresh", func(w http.ResponseWriter, r *http.Request) {
		s.Refresh(r.Context())
		state(w, r)
	})
	mux.HandleFunc("POST /api/computer/pair", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Code string `json:"code"`
		}
		if json.NewDecoder(r.Body).Decode(&in) != nil || in.Code == "" {
			respond(w, 400, map[string]string{"error": "Enter the code Ebox shows"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		if err := s.Pair(ctx, in.Code); err != nil {
			respond(w, 409, map[string]string{"error": err.Error()})
			return
		}
		state(w, r)
	})
	mux.HandleFunc("POST /api/computer/unpair", func(w http.ResponseWriter, r *http.Request) {
		if err := s.Unpair(r.Context()); err != nil {
			respond(w, 409, map[string]string{"error": err.Error()})
			return
		}
		state(w, r)
	})
	mux.HandleFunc("POST /api/computer/answer", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			ID       string   `json:"id"`
			Decision Decision `json:"decision"`
		}
		if json.NewDecoder(r.Body).Decode(&in) != nil || !s.Gate.Answer(in.ID, in.Decision) {
			respond(w, 409, map[string]string{"error": "That step is no longer waiting"})
			return
		}
		state(w, r)
	})
	mux.HandleFunc("POST /api/computer/forget-system", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Origin string `json:"origin"`
		}
		if json.NewDecoder(r.Body).Decode(&in) != nil || in.Origin == "" || s.Systems == nil {
			respond(w, 400, map[string]string{"error": "Choose the system to forget"})
			return
		}
		if err := s.Systems.Forget(in.Origin); err != nil {
			respond(w, 409, map[string]string{"error": err.Error()})
			return
		}
		state(w, r)
	})
	mux.HandleFunc("POST /api/computer/stop", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		defer cancel()
		s.Stop(ctx)
		state(w, r)
	})
	mux.HandleFunc("POST /api/computer/permissions", func(w http.ResponseWriter, r *http.Request) {
		RequestPermissions()
		state(w, r)
	})
	return mux
}
