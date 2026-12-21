package computeruse

import (
	"context"
	"regexp"
	"sync"
	"time"
)

// Decision is the person's answer to a step that needs their approval.
type Decision string

const (
	Deny      Decision = "deny"
	AllowOnce Decision = "once"
	AllowTask Decision = "task"
)

// Prompt is a step waiting for the person: what it is, why it asks, and
// the screen it would act on.
type Prompt struct {
	ID         string    `json:"id"`
	ThreadID   string    `json:"thread_id"`
	Action     string    `json:"action"`
	Step       string    `json:"step"`
	Summary    string    `json:"summary"`
	Reason     string    `json:"reason"`
	Screenshot string    `json:"screenshot,omitempty"`
	Expires    time.Time `json:"expires"`
}

// ConfirmTimeout is how long a prompt waits before it counts as denied. It
// is shorter than the server's wait for the result, so the server hears the
// denial rather than timing out itself.
const ConfirmTimeout = 2 * time.Minute

// Gate holds at most one prompt at a time: steps run one after another.
type Gate struct {
	Timeout time.Duration
	// OnAsk brings Connect's window forward; called without the lock held.
	OnAsk func()

	mu      sync.Mutex
	pending *Prompt
	answer  chan Decision
}

// Ask shows p and waits for the person. No answer in time, a cancelled
// step and a closed context all count as Deny.
func (g *Gate) Ask(ctx context.Context, p Prompt) Decision {
	timeout := g.Timeout
	if timeout <= 0 {
		timeout = ConfirmTimeout
	}
	p.Expires = time.Now().Add(timeout)
	ch := make(chan Decision, 1)
	g.mu.Lock()
	g.pending = &p
	g.answer = ch
	onAsk := g.OnAsk
	g.mu.Unlock()
	if onAsk != nil {
		onAsk()
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	var d Decision
	select {
	case d = <-ch:
	case <-timer.C:
		d = Deny
	case <-ctx.Done():
		d = Deny
	}
	g.mu.Lock()
	if g.answer == ch {
		g.pending, g.answer = nil, nil
	}
	g.mu.Unlock()
	return d
}

// Answer gives the person's decision for prompt id; false when no such
// prompt is waiting.
func (g *Gate) Answer(id string, d Decision) bool {
	if d != AllowOnce && d != AllowTask {
		d = Deny
	}
	g.mu.Lock()
	if g.pending == nil || g.pending.ID != id {
		g.mu.Unlock()
		return false
	}
	ch := g.answer
	g.pending, g.answer = nil, nil
	g.mu.Unlock()
	// Buffered for exactly this one answer: never blocks.
	ch <- d
	return true
}

// Pending is the prompt waiting for the person, if any.
func (g *Gate) Pending() *Prompt {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.pending == nil {
		return nil
	}
	p := *g.pending
	return &p
}

// Cancel denies the waiting prompt when it is for command id, or for any
// command when id is empty.
func (g *Gate) Cancel(id string) {
	g.mu.Lock()
	p := g.pending
	g.mu.Unlock()
	if p != nil && (id == "" || p.ID == id) {
		g.Answer(p.ID, Deny)
	}
}

// Mask is what a typed secret shows as in prompts and in the local log.
const Mask = "••••••"

var secretHint = regexp.MustCompile(`(?i)pass|pwd|otp|pin\b|cvv|cvc|secret|token|mật khẩu|mat-khau|matkhau`)

// MaskArgs is args with the typed text hidden when it is a secret: marked
// secret by the agent, or typed into a field whose selector says password.
// Ebox masks its record by the same rule.
func MaskArgs(action string, args map[string]any) map[string]any {
	out := make(map[string]any, len(args))
	for k, v := range args {
		out[k] = v
	}
	if action != "type" && action != "desktop_type" {
		return out
	}
	if _, ok := out["text"].(string); !ok {
		return out
	}
	selector, _ := out["selector"].(string)
	if secret, _ := out["secret"].(bool); secret || secretHint.MatchString(selector) {
		out["text"] = Mask
	}
	return out
}
