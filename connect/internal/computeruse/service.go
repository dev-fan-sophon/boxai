package computeruse

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"os"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

// Executor runs steps on this computer.
type Executor interface {
	// Run takes the step. It never asks the person; the Service has.
	Run(ctx context.Context, cmd Command) Result
	// Risk is why the step needs the person's approval, from what only the
	// computer sees (a submit button, a file input, Enter in a form), or "".
	Risk(ctx context.Context, cmd Command) string
	// Preview is a base64 PNG of what the step would act on, for the prompt.
	Preview(ctx context.Context, cmd Command) string
}

// TokenStore keeps the device token: auth.json, beside the BoxAI session.
type TokenStore interface {
	Load(ctx context.Context) (string, error)
	Save(ctx context.Context, token string) error
	Clear(ctx context.Context) error
}

var browserActions = map[string]bool{"open_url": true, "screenshot": true, "click": true, "type": true, "key": true, "scroll": true, "read_page": true, "wait": true}
var desktopActions = map[string]bool{"desktop_screenshot": true, "desktop_click": true, "desktop_type": true, "desktop_key": true}

// Reasons a prompt gives; the GUI words them.
const (
	ReasonMarked   = "marked"   // Ebox or the agent marked the step risky
	ReasonDesktop  = "desktop"  // whole-screen control
	ReasonSubmit   = "submit"   // submits a form
	ReasonFile     = "file"     // chooses a file to upload
	ReasonDownload = "download" // downloads a file

	ReasonSystem     = "system"      // lets Ebox read a system in the company's network
	ReasonSystemCert = "system_cert" // the same, and no known authority signed its certificate
)

// Entry is one step in the local log the Account tab shows.
type Entry struct {
	ID       string         `json:"id"`
	ThreadID string         `json:"thread_id"`
	Action   string         `json:"action"`
	Args     map[string]any `json:"args"`
	OK       bool           `json:"ok"`
	Error    string         `json:"error,omitempty"`
	At       time.Time      `json:"at"`
}

// State is what the Account tab shows.
type State struct {
	Paired      bool    `json:"paired"`
	Online      bool    `json:"online"`
	DeviceName  string  `json:"device_name,omitempty"`
	Error       string  `json:"error,omitempty"`
	Current     *Entry  `json:"current,omitempty"`
	Prompt      *Prompt `json:"prompt,omitempty"`
	Log         []Entry `json:"log"`
	AllowedTask int     `json:"allowed_tasks"`
	// Systems are the addresses in the company's network Ebox may read.
	Systems []System `json:"systems,omitempty"`
}

type queued struct {
	cmd Command
	at  time.Time
}

// Service is the long-poll loop and the steps it runs, one at a time.
type Service struct {
	Client *Client
	Store  TokenStore
	Exec   Executor
	Gate   *Gate
	// Systems is nil where no system in the company's network can be read.
	Systems *Systems

	mu       sync.Mutex
	token    string
	loaded   bool
	name     string
	online   bool
	lastErr  string
	current  *Entry
	log      []Entry
	allowed  map[string]bool
	stopped  map[string]time.Time
	running  map[string]context.CancelFunc
	runningT string
	started  bool
	wake     chan struct{}
	work     chan queued
	requests chan struct{}
}

func (s *Service) init() {
	if s.wake == nil {
		s.wake = make(chan struct{}, 1)
		s.work = make(chan queued, 64)
		s.requests = make(chan struct{}, maxSystemRequests)
		s.allowed = map[string]bool{}
		s.stopped = map[string]time.Time{}
		s.running = map[string]context.CancelFunc{}
	}
	if s.Gate == nil {
		s.Gate = &Gate{}
	}
}

// Start runs the loop until ctx ends. It waits quietly while unpaired.
func (s *Service) Start(ctx context.Context) {
	s.mu.Lock()
	s.init()
	if s.started {
		s.mu.Unlock()
		return
	}
	s.started = true
	s.mu.Unlock()
	go s.worker(ctx)
	go s.loop(ctx)
}

func (s *Service) currentToken(ctx context.Context) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.loaded {
		return s.token, nil
	}
	t, err := s.Store.Load(ctx)
	if err != nil {
		// Unknown, not unpaired: try again later rather than forgetting it.
		return "", err
	}
	s.token, s.loaded = t, true
	return t, nil
}

func (s *Service) poke() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *Service) loop(ctx context.Context) {
	backoff := time.Second
	sleep := func(d time.Duration) {
		t := time.NewTimer(d)
		defer t.Stop()
		select {
		case <-ctx.Done():
		case <-t.C:
		case <-s.wake:
		}
	}
	for ctx.Err() == nil {
		token, err := s.currentToken(ctx)
		if err != nil {
			s.setOnline(false, err.Error())
			sleep(time.Minute)
			continue
		}
		if token == "" {
			s.setOnline(false, "")
			sleep(time.Hour)
			continue
		}
		cmd, err := s.Client.Next(ctx, token)
		if errors.Is(err, ErrUnpaired) {
			s.forget(ctx, token, err.Error())
			continue
		}
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			s.setOnline(false, err.Error())
			// Backoff with jitter, so many computers don't return at once.
			sleep(backoff + time.Duration(rand.Int64N(int64(backoff/2)+1)))
			backoff = min(backoff*2, time.Minute)
			continue
		}
		backoff = time.Second
		s.setOnline(true, "")
		if cmd != nil {
			s.dispatch(ctx, *cmd)
		}
	}
}

func (s *Service) setOnline(online bool, msg string) {
	s.mu.Lock()
	s.online, s.lastErr = online, msg
	s.mu.Unlock()
}

// forget drops a token Ebox refused, unless a new pairing replaced it meanwhile.
func (s *Service) forget(ctx context.Context, token, msg string) {
	s.mu.Lock()
	if s.token != token {
		s.mu.Unlock()
		return
	}
	s.token, s.name, s.online, s.lastErr = "", "", false, msg
	s.mu.Unlock()
	if err := s.Store.Clear(ctx); err != nil {
		log.Printf("computer use: forgetting the device token: %v", err)
	}
	s.forgetSystems()
}

func (s *Service) forgetSystems() {
	if s.Systems == nil {
		return
	}
	if err := s.Systems.Clear(); err != nil {
		log.Printf("computer use: forgetting the allowed systems: %v", err)
	}
}

// dispatch handles control commands at once and queues steps for the worker.
// Requests to an allowed system go beside the worker: they touch nothing on
// the screen and must not wait for a step the person is thinking about.
func (s *Service) dispatch(ctx context.Context, cmd Command) {
	switch cmd.Action {
	case "stop":
		s.stopThread(cmd.ThreadID)
		return
	case "cancel":
		id, _ := cmd.Args["command_id"].(string)
		s.cancelCommand(id)
		return
	case actionSystemRequest:
		if s.Systems != nil {
			go func() {
				s.requests <- struct{}{}
				defer func() { <-s.requests }()
				s.send(cmd.ID, s.requestSystem(ctx, cmd))
			}()
			return
		}
	}
	select {
	case s.work <- queued{cmd: cmd, at: time.Now()}:
	default:
		go s.send(cmd.ID, Result{Error: "This computer has too many steps waiting."})
	}
}

func (s *Service) cancelCommand(id string) {
	if id == "" {
		return
	}
	s.Gate.Cancel(id)
	s.mu.Lock()
	cancel := s.running[id]
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
}

// stopThread ends the running step of a thread and every step of it that
// arrived before now. Later steps of the thread run again: by then Ebox
// has let the agent go on, after the person wrote to it.
func (s *Service) stopThread(threadID string) {
	s.mu.Lock()
	s.stopped[threadID] = time.Now()
	delete(s.allowed, threadID)
	var cancels []context.CancelFunc
	if s.runningT == threadID || threadID == "" {
		for _, c := range s.running {
			cancels = append(cancels, c)
		}
	}
	prompt := s.Gate.Pending()
	s.mu.Unlock()
	if prompt != nil && (threadID == "" || prompt.ThreadID == threadID) {
		s.Gate.Cancel(prompt.ID)
	}
	for _, c := range cancels {
		c()
	}
}

// Stop is the person's Stop button: everything running or waiting ends now,
// and Ebox is told, so it ends the agent's queued steps too.
func (s *Service) Stop(ctx context.Context) {
	s.mu.Lock()
	s.init()
	thread, token := s.runningT, s.token
	s.mu.Unlock()
	if p := s.Gate.Pending(); p != nil {
		thread = p.ThreadID
	}
	s.stopThread("")
	if token == "" {
		return
	}
	// With no thread named, Ebox stops every task waiting on this computer.
	if err := s.Client.Stop(ctx, token, thread); err != nil {
		log.Printf("computer use: telling Ebox to stop: %v", err)
	}
}

func (s *Service) worker(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case q := <-s.work:
			s.mu.Lock()
			at, stopped := s.stopped[q.cmd.ThreadID]
			stopAll, all := s.stopped[""]
			s.mu.Unlock()
			if stopped && !q.at.After(at) || all && !q.at.After(stopAll) {
				s.send(q.cmd.ID, Result{Stopped: true, Error: "The person stopped computer use for this task."})
				continue
			}
			s.send(q.cmd.ID, s.Execute(ctx, q.cmd))
		}
	}
}

func (s *Service) send(id string, r Result) {
	s.mu.Lock()
	token := s.token
	s.mu.Unlock()
	if token == "" {
		return
	}
	for attempt := range 3 {
		err := s.Client.Send(context.Background(), token, id, r)
		// Only an Ebox that wasn't reached, or failed itself, is asked
		// again: one that refused (the step ended there) would refuse again.
		var refused *AnswerError
		if err == nil || errors.Is(err, ErrUnpaired) || errors.As(err, &refused) && refused.Status < 500 {
			return
		}
		log.Printf("computer use: sending a result (try %d): %v", attempt+1, err)
		time.Sleep(time.Duration(attempt+1) * 2 * time.Second)
	}
}

// Execute runs one step: asks the person when it needs approval, then runs
// it. Exported for tests and for the worker.
func (s *Service) Execute(ctx context.Context, cmd Command) Result {
	s.mu.Lock()
	s.init()
	s.mu.Unlock()
	system := cmd.Action == actionAllowSystem && s.Systems != nil
	if !browserActions[cmd.Action] && !desktopActions[cmd.Action] && !system {
		return Result{Error: fmt.Sprintf("unknown action %q", cmd.Action)}
	}
	if cmd.Args == nil {
		cmd.Args = map[string]any{}
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	s.mu.Lock()
	s.running[cmd.ID] = cancel
	s.runningT = cmd.ThreadID
	allowed := s.allowed[cmd.ThreadID]
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.running, cmd.ID)
		s.runningT = ""
		s.current = nil
		s.mu.Unlock()
	}()

	if system {
		return s.record(cmd, s.allowSystem(ctx, cmd))
	}
	// What the page shows is the most specific reason; then Ebox's mark.
	// The whole screen shows more than the task: the first desktop step
	// of a task always asks.
	reason := ""
	if !allowed {
		reason = s.Exec.Risk(ctx, cmd)
	}
	switch {
	case reason != "":
	case cmd.Confirm:
		reason = ReasonMarked
	case desktopActions[cmd.Action]:
		reason = ReasonDesktop
	}
	if reason != "" && !allowed {
		step, _ := cmd.Args["step"].(string)
		d := s.Gate.Ask(ctx, Prompt{
			ID: cmd.ID, ThreadID: cmd.ThreadID, Action: cmd.Action, Step: step,
			Summary: Describe(cmd), Reason: reason, Screenshot: s.Exec.Preview(ctx, cmd),
		})
		if ctx.Err() != nil {
			return s.record(cmd, Result{Stopped: true, Error: "The person stopped computer use for this task."})
		}
		switch d {
		case AllowTask:
			s.mu.Lock()
			s.allowed[cmd.ThreadID] = true
			s.mu.Unlock()
		case AllowOnce:
		default:
			return s.record(cmd, Result{Denied: true, Error: "The person denied this step on their computer."})
		}
	}
	s.mu.Lock()
	s.current = &Entry{ID: cmd.ID, ThreadID: cmd.ThreadID, Action: cmd.Action, Args: MaskArgs(cmd.Action, cmd.Args), At: time.Now()}
	s.mu.Unlock()
	r := s.Exec.Run(ctx, cmd)
	if ctx.Err() != nil && !r.OK {
		r = Result{Stopped: true, Error: "The person stopped computer use for this task."}
	}
	return s.record(cmd, r)
}

func (s *Service) record(cmd Command, r Result) Result {
	args := MaskArgs(cmd.Action, cmd.Args)
	if r.SecretField {
		args["text"] = Mask
	}
	s.mu.Lock()
	s.log = append(s.log, Entry{ID: cmd.ID, ThreadID: cmd.ThreadID, Action: cmd.Action, Args: args, OK: r.OK, Error: r.Error, At: time.Now()})
	if len(s.log) > 50 {
		s.log = s.log[len(s.log)-50:]
	}
	s.mu.Unlock()
	return r
}

// Describe is a step in one line for the prompt, with secrets masked.
func Describe(cmd Command) string {
	args := MaskArgs(cmd.Action, cmd.Args)
	keys := make([]string, 0, len(args))
	for k := range args {
		if k != "step" && k != "risky" && k != "secret" {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	parts := []string{cmd.Action}
	for _, k := range keys {
		v := fmt.Sprint(args[k])
		if len([]rune(v)) > 120 {
			v = string([]rune(v)[:120]) + "…"
		}
		parts = append(parts, k+"="+v)
	}
	return strings.Join(parts, " ")
}

// Pair claims code in Ebox and keeps the token.
func (s *Service) Pair(ctx context.Context, code string) error {
	host, _ := os.Hostname()
	if host == "" {
		host = "Computer"
	}
	token, name, err := s.Client.Claim(ctx, code, host, runtime.GOOS+"/"+runtime.GOARCH)
	if err != nil {
		return err
	}
	if err := s.Store.Save(ctx, token); err != nil {
		return err
	}
	s.mu.Lock()
	s.init()
	s.token, s.loaded, s.name, s.lastErr = token, true, name, ""
	s.mu.Unlock()
	s.poke()
	return nil
}

// Unpair revokes the token in Ebox (best effort) and forgets it here.
func (s *Service) Unpair(ctx context.Context) error {
	s.mu.Lock()
	s.init()
	token := s.token
	s.mu.Unlock()
	if token == "" {
		token, _ = s.Store.Load(ctx)
	}
	if token != "" {
		if err := s.Client.Unpair(ctx, token); err != nil && !errors.Is(err, ErrUnpaired) {
			log.Printf("computer use: unpairing in Ebox: %v", err)
		}
	}
	s.stopThread("")
	if err := s.Store.Clear(ctx); err != nil {
		return err
	}
	s.forgetSystems()
	s.mu.Lock()
	s.token, s.loaded, s.name, s.online, s.lastErr = "", true, "", false, ""
	s.allowed = map[string]bool{}
	s.mu.Unlock()
	s.poke()
	return nil
}

// Snapshot is the state for the GUI.
func (s *Service) Snapshot(ctx context.Context) State {
	token, err := s.currentToken(ctx)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.init()
	st := State{Paired: token != "", Online: s.online && token != "", DeviceName: s.name, Error: s.lastErr, Log: append([]Entry(nil), s.log...), AllowedTask: len(s.allowed)}
	if err != nil {
		st.Error = err.Error()
	}
	if s.current != nil {
		c := *s.current
		st.Current = &c
	}
	st.Prompt = s.Gate.Pending()
	if s.Systems != nil {
		list, err := s.Systems.List()
		if err != nil && st.Error == "" {
			st.Error = "The list of allowed systems can't be read, so none is"
		}
		st.Systems = list
	}
	return st
}

// Refresh asks Ebox for this computer's name, as the person may rename it there.
func (s *Service) Refresh(ctx context.Context) {
	token, err := s.currentToken(ctx)
	if err != nil || token == "" {
		return
	}
	name, err := s.Client.Heartbeat(ctx, token)
	if errors.Is(err, ErrUnpaired) {
		s.forget(ctx, token, err.Error())
		return
	}
	if err == nil {
		s.mu.Lock()
		s.name = name
		s.mu.Unlock()
	}
}
