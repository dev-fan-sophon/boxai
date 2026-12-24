package openai

import (
	"context"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/gorilla/websocket"
)

const (
	liveMaxSeconds = 3600
	// LiveUnitMs is the length of one billed audio unit, the same as Soniox's.
	LiveUnitMs = 120
)

// LiveSession relays one GPT-Live conversation over its primary WebSocket and
// meters it by duration: the vendor bills an open session by the second, with
// or without speech.
type LiveSession struct {
	URL, Key, Model string
	Usage           dto.RealtimeUsage
}

// liveClientEvents are the events a client may send after session.start. The
// rest, such as Responses delegation, would run models this session does not meter.
var liveClientEvents = map[string]bool{
	"session.input_audio.append":  true,
	"session.input_audio.mute":    true,
	"session.input_audio.unmute":  true,
	"session.instructions.append": true,
	"session.thinking.append":     true,
	"session.commentary.append":   true,
	"session.close":               true,
}

func liveUnits(seconds float64) int {
	return int(math.Ceil(min(max(seconds, 0), liveMaxSeconds+60) * 1000 / LiveUnitMs))
}

// liveStart checks the client's first message and pins what routing and billing
// decided: the model, no stored recording, and delegation to the client only.
func liveStart(message []byte, model string) ([]byte, error) {
	var start map[string]any
	if common.Unmarshal(message, &start) != nil || start["type"] != "session.start" {
		return nil, errors.New("the first message must be session.start")
	}
	session, ok := start["session"].(map[string]any)
	if !ok {
		return nil, errors.New("session.start needs a session")
	}
	if delegation, ok := session["delegation"]; ok && delegation != nil {
		if config, ok := delegation.(map[string]any); !ok || config["type"] != "client" {
			return nil, errors.New("only client delegation is supported")
		}
	}
	session["model"] = model
	session["store"] = false
	delete(session, "triggers")
	return common.Marshal(start)
}

type liveFrame struct {
	data []byte
	err  error
}

func liveFrames(ctx context.Context, ws *websocket.Conn) <-chan liveFrame {
	ch := make(chan liveFrame)
	go func() {
		for {
			_, data, err := ws.ReadMessage()
			select {
			case ch <- liveFrame{data, err}:
			case <-ctx.Done():
				return
			}
			if err != nil {
				return
			}
		}
	}()
	return ch
}

func liveWrite(ws *websocket.Conn, data []byte) error {
	_ = ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
	return ws.WriteMessage(websocket.TextMessage, data)
}

// Stream relays until either side closes. reserve receives the cumulative
// units and refuses when the payer cannot fund them.
func (s *LiveSession) Stream(parent context.Context, client *websocket.Conn, reserve func(units int) error) error {
	ctx, cancel := context.WithTimeout(parent, liveMaxSeconds*time.Second)
	defer cancel()
	client.SetReadLimit(1 << 20)
	_ = client.SetReadDeadline(time.Now().Add(10 * time.Second))
	_, message, err := client.ReadMessage()
	if err != nil {
		return errors.New("the first message must be session.start")
	}
	_ = client.SetReadDeadline(time.Time{})
	start, err := liveStart(message, s.Model)
	if err != nil {
		return err
	}
	dialer := websocket.Dialer{HandshakeTimeout: 8 * time.Second, Proxy: http.ProxyFromEnvironment}
	upstream, response, err := dialer.DialContext(ctx, s.URL, http.Header{"Authorization": {"Bearer " + s.Key}})
	if err != nil {
		if response != nil {
			return errors.New("live voice refused the connection: " + response.Status)
		}
		return errors.New("live voice unavailable")
	}
	defer upstream.Close()
	upstream.SetReadLimit(4 << 20)
	if liveWrite(upstream, start) != nil {
		return errors.New("live voice unavailable")
	}

	var started time.Time
	reported, closed := 0.0, false
	defer func() {
		if started.IsZero() {
			return
		}
		seconds := reported
		if !closed {
			// Without the closing report the vendor still bills the open time.
			seconds = max(seconds, time.Since(started).Seconds())
		}
		units := liveUnits(seconds)
		s.Usage.InputTokens, s.Usage.TotalTokens = units, units
		s.Usage.InputTokenDetails.AudioTokens = units
	}()

	fromClient, fromUpstream := liveFrames(ctx, client), liveFrames(ctx, upstream)
	meter := time.NewTicker(time.Second)
	defer meter.Stop()
	// Once the client has gone, the vendor gets a moment to send its final usage.
	var final <-chan time.Time
	gone := false
	finish := func() {
		if !gone {
			gone, fromClient, final = true, nil, time.After(3*time.Second)
			_ = liveWrite(upstream, []byte(`{"type":"session.close"}`))
		}
	}
	var failure error
	for {
		select {
		case <-ctx.Done():
			return errors.New("session expired")
		case <-final:
			return failure
		case <-meter.C:
			if started.IsZero() || gone {
				continue
			}
			if err := reserve(liveUnits(max(reported, time.Since(started).Seconds()))); err != nil {
				failure = err
				finish()
			}
		case frame := <-fromClient:
			if frame.err != nil {
				finish()
				continue
			}
			var event struct {
				Type string `json:"type"`
			}
			if common.Unmarshal(frame.data, &event) != nil || !liveClientEvents[event.Type] {
				failure = errors.New("unsupported event: " + common.LocalLogPreview(event.Type))
				finish()
				continue
			}
			if liveWrite(upstream, frame.data) != nil {
				return errors.New("live voice disconnected")
			}
		case frame := <-fromUpstream:
			if frame.err != nil {
				if closed || gone {
					return failure
				}
				return errors.New("live voice disconnected")
			}
			var event struct {
				Type  string `json:"type"`
				Usage struct {
					Seconds float64 `json:"seconds"`
				} `json:"usage"`
			}
			if common.Unmarshal(frame.data, &event) != nil {
				return errors.New("live voice sent an unreadable event")
			}
			switch event.Type {
			case "session.started":
				started = time.Now()
			case "session.usage.updated", "session.closed":
				reported = max(reported, event.Usage.Seconds)
				closed = event.Type == "session.closed"
			}
			if !gone && liveWrite(client, frame.data) != nil {
				finish()
			}
			if closed {
				return failure
			}
		}
	}
}

// LiveURL is the primary WebSocket of a channel's base URL.
func LiveURL(baseURL string) string {
	return "ws" + strings.TrimPrefix(strings.TrimRight(baseURL, "/"), "http") + "/v1/live/sessions"
}
