// Package computeruse lets an Ebox agent operate this computer for the
// BoxAI user who paired it: a browser window Connect owns, and the whole
// desktop when the person allows it. Ebox queues each step on its server;
// this package fetches the steps with a long poll, asks the person before
// any step that commits something, runs it and sends the result back.
package computeruse

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Command is one step Ebox asks this computer to take. The control actions
// "stop" and "cancel" come on the same channel and are never answered.
type Command struct {
	ID       string         `json:"id"`
	ThreadID string         `json:"thread_id"`
	Action   string         `json:"action"`
	Args     map[string]any `json:"args"`
	// Confirm says Ebox wants the person asked; this computer may ask on
	// its own as well (see Executor.Risk).
	Confirm bool `json:"confirm"`
}

// Result is the answer to a Command, as Ebox's /devices/results expects it.
type Result struct {
	OK          bool   `json:"ok"`
	Text        string `json:"text,omitempty"`
	Screenshot  string `json:"screenshot_png_base64,omitempty"`
	URL         string `json:"url,omitempty"`
	Title       string `json:"title,omitempty"`
	Error       string `json:"error,omitempty"`
	Denied      bool   `json:"denied,omitempty"`
	Stopped     bool   `json:"stopped,omitempty"`
	SecretField bool   `json:"secret_field,omitempty"`

	// Code is why a system in the company's network could not be read.
	Code string `json:"code,omitempty"`
	// Status, Cookies and Body (base64) are such a system's answer.
	Status  int      `json:"status,omitempty"`
	Cookies []string `json:"cookies,omitempty"`
	Body    string   `json:"body_base64,omitempty"`
}

// ErrUnpaired is a device token Ebox no longer accepts: revoked in Ebox, or
// never valid.
var ErrUnpaired = errors.New("this computer is no longer paired with Ebox")

// AnswerError is Ebox refusing a request, as opposed to not being reached.
type AnswerError struct {
	Status  int
	Message string
}

func (e *AnswerError) Error() string { return e.Message }

// Client speaks Ebox's device API under Base (https://you-box.com/ebox-api).
type Client struct {
	Base string
	HTTP *http.Client
}

// pollTimeout is longer than the server's 25 s wait, so an empty poll ends
// on the server's answer rather than on our clock.
const pollTimeout = 40 * time.Second

func (c *Client) do(ctx context.Context, method, path, token string, body, out any) error {
	var payload io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		payload = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(c.Base, "/")+path, payload)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Device "+token)
	}
	hc := c.HTTP
	if hc == nil {
		hc = http.DefaultClient
	}
	resp, err := hc.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return errors.New("Ebox is unreachable")
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return errors.New("Ebox's answer was cut off")
	}
	var envelope struct {
		Success bool            `json:"success"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	_ = json.Unmarshal(b, &envelope)
	if resp.StatusCode == http.StatusUnauthorized && token != "" {
		return ErrUnpaired
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 || !envelope.Success {
		if envelope.Message != "" {
			return &AnswerError{Status: resp.StatusCode, Message: envelope.Message}
		}
		return &AnswerError{Status: resp.StatusCode, Message: "Ebox answered " + resp.Status}
	}
	if out == nil || len(envelope.Data) == 0 {
		return nil
	}
	return json.Unmarshal(envelope.Data, out)
}

// Claim trades a pairing code shown in Ebox for this computer's device token.
func (c *Client) Claim(ctx context.Context, code, name, platform string) (token, deviceName string, err error) {
	var out struct {
		Token  string `json:"token"`
		Device struct {
			Name string `json:"name"`
		} `json:"device"`
	}
	err = c.do(ctx, "POST", "/devices/claim", "", map[string]string{"code": code, "name": name, "platform": platform}, &out)
	if err != nil {
		return "", "", err
	}
	if out.Token == "" {
		return "", "", errors.New("Ebox gave no device token")
	}
	return out.Token, out.Device.Name, nil
}

// Next waits for the next command; nil when the server's wait ended empty.
func (c *Client) Next(ctx context.Context, token string) (*Command, error) {
	ctx, cancel := context.WithTimeout(ctx, pollTimeout)
	defer cancel()
	var out *Command
	if err := c.do(ctx, "GET", "/devices/next", token, nil, &out); err != nil {
		return nil, err
	}
	return out, nil
}

// Send answers command id.
func (c *Client) Send(ctx context.Context, token, id string, r Result) error {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	return c.do(ctx, "POST", "/devices/results/"+url.PathEscape(id), token, r, nil)
}

// Heartbeat marks the computer online and gives its name in Ebox.
func (c *Client) Heartbeat(ctx context.Context, token string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var out struct {
		Name string `json:"name"`
	}
	err := c.do(ctx, "POST", "/devices/heartbeat", token, map[string]string{}, &out)
	return out.Name, err
}

// Stop tells Ebox the person pressed Stop on this computer.
func (c *Client) Stop(ctx context.Context, token, threadID string) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	return c.do(ctx, "POST", "/devices/self/stop", token, map[string]string{"thread_id": threadID}, nil)
}

// Unpair revokes this computer's token in Ebox.
func (c *Client) Unpair(ctx context.Context, token string) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	return c.do(ctx, "DELETE", "/devices/self", token, nil, nil)
}
