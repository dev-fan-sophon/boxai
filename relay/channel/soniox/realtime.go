package soniox

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/gorilla/websocket"
)

const maxSeconds = 3600

type Session struct {
	key, sttURL, ttsURL string
	Usage               dto.RealtimeUsage
}

func NewSession(key string) *Session {
	return &Session{key: key, sttURL: "wss://stt-rt.soniox.com/transcribe-websocket", ttsURL: "wss://tts-rt.soniox.com/tts-websocket"}
}

type translation struct {
	Type   string `json:"type"`
	Target string `json:"target_language,omitempty"`
	A      string `json:"language_a,omitempty"`
	B      string `json:"language_b,omitempty"`
}

type config struct {
	Translation *translation `json:"translation,omitempty"`
	Hints       []string     `json:"language_hints,omitempty"`
	Speakers    *bool        `json:"enable_speaker_diarization,omitempty"`
	Voice       string       `json:"voice,omitempty"`
}

var language = regexp.MustCompile(`^[a-z]{2,3}$`)

func (c config) valid() bool {
	if len(c.Hints) > 10 || len(c.Voice) > 50 {
		return false
	}
	for _, hint := range c.Hints {
		if !language.MatchString(hint) {
			return false
		}
	}
	t := c.Translation
	if t == nil {
		return c.Voice == ""
	}
	switch t.Type {
	case "one_way":
		return language.MatchString(t.Target) && t.A == "" && t.B == ""
	case "two_way":
		return language.MatchString(t.A) && language.MatchString(t.B) && t.A != t.B && t.Target == ""
	}
	return false
}

type token struct {
	Text     string `json:"text"`
	Final    bool   `json:"is_final"`
	Status   string `json:"translation_status"`
	Language string `json:"language"`
}

type utterance struct{ text, lang string }

// Hypotheses replace one another. Only final translation tokens can be spoken.
func (u *utterance) collect(tokens []token, finished bool) []utterance {
	var ready []utterance
	flush := func() {
		if strings.TrimSpace(u.text) != "" {
			ready = append(ready, *u)
		}
		*u = utterance{}
	}
	for _, t := range tokens {
		if !t.Final {
			continue
		}
		if t.Text == "<end>" || t.Text == "<fin>" {
			flush()
			continue
		}
		if t.Status != "translation" {
			continue
		}
		if u.lang != t.Language {
			flush()
			u.lang = t.Language
		}
		u.text += t.Text
		if len(u.text) >= 256 || strings.ContainsAny(t.Text, "。！？!?\n") || strings.HasSuffix(strings.TrimSpace(t.Text), ".") {
			flush()
		}
	}
	if finished {
		flush()
	}
	return ready
}

func dial(ctx context.Context, url, key string) (*websocket.Conn, error) {
	d := websocket.Dialer{HandshakeTimeout: 8 * time.Second, Proxy: http.ProxyFromEnvironment}
	ws, _, err := d.DialContext(ctx, url, http.Header{"Authorization": {"Bearer " + key}})
	if err == nil {
		ws.SetReadLimit(1 << 20)
	}
	return ws, err
}

func send(ws *websocket.Conn, v any) error {
	b, err := common.Marshal(v)
	if err != nil {
		return err
	}
	ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
	return ws.WriteMessage(websocket.TextMessage, b)
}

type frame struct {
	kind int
	data []byte
	err  error
}

func readFrames(ctx context.Context, ws *websocket.Conn) <-chan frame {
	ch := make(chan frame)
	go func() {
		for {
			kind, b, err := ws.ReadMessage()
			select {
			case ch <- frame{kind, b, err}:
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

type speech struct {
	ID         string `json:"stream_id"`
	Language   string `json:"language"`
	Audio      []byte `json:"audio,omitempty"`
	End        bool   `json:"audio_end"`
	Terminated bool   `json:"terminated,omitempty"`
	Error      int    `json:"error_code,omitempty"`
}

// One worker preserves playback order without blocking captions on synthesis.
func (s *Session) synthesize(ctx context.Context, voice string, jobs <-chan utterance, out chan<- speech) {
	defer close(out)
	var ws *websocket.Conn
	defer func() {
		if ws != nil {
			ws.Close()
		}
	}()
	idle := time.NewTimer(25 * time.Second)
	defer idle.Stop()
	for id := 1; ; id++ {
		select {
		case <-ctx.Done():
			return
		case <-idle.C:
			if ws != nil {
				ws.Close()
				ws = nil
			}
		case job, ok := <-jobs:
			if !ok {
				return
			}
			if ws == nil {
				var err error
				ws, err = dial(ctx, s.ttsURL, s.key)
				if err != nil {
					return
				}
			}
			conn := ws
			stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
			err := playStream(ctx, ws, job, voice, strconv.Itoa(id), out)
			stop()
			if err != nil || ctx.Err() != nil {
				return
			}
			idle.Reset(25 * time.Second)
		}
	}
}

func playStream(ctx context.Context, ws *websocket.Conn, job utterance, voice, id string, out chan<- speech) error {
	if err := send(ws, map[string]any{"stream_id": id, "language": job.lang, "model": "tts-rt-v2", "voice": voice, "audio_format": "pcm_s16le", "sample_rate": 24000}); err != nil {
		return err
	}
	if err := send(ws, map[string]any{"stream_id": id, "text": job.text, "text_end": true}); err != nil {
		return err
	}
	ended := false
	for {
		ws.SetReadDeadline(time.Now().Add(15 * time.Second))
		_, b, err := ws.ReadMessage()
		if err != nil {
			return err
		}
		var s speech
		if common.Unmarshal(b, &s) != nil || s.Error != 0 || s.ID != id || len(s.Audio)%2 != 0 {
			return errors.New("synthesis failed")
		}
		if s.Terminated {
			if !ended {
				return errors.New("incomplete audio")
			}
			select {
			case out <- s:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		ended = s.End
		s.Language = job.lang
		select {
		case out <- s:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

// Stream owns all client writes and metering. The callback receives cumulative
// 120 ms units, rounded only after adding all PCM samples, never per packet.
func (session *Session) Stream(parent context.Context, client *websocket.Conn, reserve func(input, output int) error) error {
	ctx, cancel := context.WithTimeout(parent, maxSeconds*time.Second)
	defer cancel()
	client.SetReadLimit(32000)
	client.SetReadDeadline(time.Now().Add(10 * time.Second))
	kind, b, err := client.ReadMessage()
	var cfg *config
	if err != nil || kind != websocket.TextMessage || common.Unmarshal(b, &cfg) != nil || cfg == nil || !cfg.valid() {
		return errors.New("invalid session configuration")
	}
	client.SetReadDeadline(time.Time{})
	stt, err := dial(ctx, session.sttURL, session.key)
	if err != nil {
		return errors.New("transcription unavailable")
	}
	defer stt.Close()
	voice := cfg.Voice
	cfg.Voice = ""
	request := struct {
		config
		Model     string `json:"model"`
		Format    string `json:"audio_format"`
		Rate      int    `json:"sample_rate"`
		Channels  int    `json:"num_channels"`
		Identify  bool   `json:"enable_language_identification"`
		Endpoints bool   `json:"enable_endpoint_detection"`
	}{*cfg, "stt-rt-v5", "pcm_s16le", 16000, 1, true, true}
	if send(stt, request) != nil {
		return errors.New("transcription unavailable")
	}
	if err := send(client, map[string]bool{"ready": true}); err != nil {
		return err
	}
	input, results := readFrames(ctx, client), readFrames(ctx, stt)
	var jobs chan utterance
	var audio chan speech
	if voice != "" {
		jobs = make(chan utterance, 16)
		audio = make(chan speech)
		go session.synthesize(ctx, voice, jobs, audio)
	}
	var pending utterance
	var inBytes, outBytes, queued, completed int
	defer func() {
		u := &session.Usage
		u.InputTokens = (inBytes + 3839) / 3840
		u.OutputTokens = (outBytes + 5759) / 5760
		u.TotalTokens = u.InputTokens + u.OutputTokens
		u.InputTokenDetails.AudioTokens = u.InputTokens
		u.OutputTokenDetails.AudioTokens = u.OutputTokens
	}()
	start := time.Now()
	idle := time.NewTimer(15 * time.Second)
	defer idle.Stop()
	ended := false
	for results != nil || audio != nil {
		select {
		case <-ctx.Done():
			return errors.New("session expired")
		case <-idle.C:
			return errors.New("audio timeout")
		case f := <-input:
			if f.err != nil {
				return errors.New("client disconnected")
			}
			if ended || len(f.data)%2 != 0 || len(f.data) > 0 && f.kind != websocket.BinaryMessage {
				return errors.New("expected PCM16 binary audio")
			}
			ended = len(f.data) == 0
			idle.Reset(15 * time.Second)
			n := inBytes + len(f.data)
			elapsed := int(time.Since(start) / time.Second)
			if n > 32000*maxSeconds || n > 32000*(elapsed+5) || n < 32000*(elapsed-5) {
				return errors.New("send audio at realtime speed")
			}
			if n > 0 {
				if err := reserve((n+3839)/3840, (outBytes+5759)/5760); err != nil {
					return err
				}
			}
			stt.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if stt.WriteMessage(f.kind, f.data) != nil {
				return errors.New("transcription write failed")
			}
			inBytes = n
		case f := <-results:
			var r struct {
				Tokens   json.RawMessage `json:"tokens"`
				Finished bool            `json:"finished"`
				Error    int             `json:"error_code"`
			}
			if f.err != nil || common.Unmarshal(f.data, &r) != nil || r.Error != 0 {
				return errors.New("transcription failed")
			}
			if len(r.Tokens) > 0 {
				if send(client, map[string]json.RawMessage{"tokens": r.Tokens}) != nil {
					return errors.New("caption delivery failed")
				}
			}
			if jobs != nil {
				var tokens []token
				if len(r.Tokens) > 0 && common.Unmarshal(r.Tokens, &tokens) != nil {
					return errors.New("invalid transcription tokens")
				}
				for _, job := range pending.collect(tokens, r.Finished) {
					select {
					case jobs <- job:
						queued++
					default:
						return errors.New("speech queue full")
					}
				}
			}
			if r.Finished {
				results = nil
				idle.Stop()
				if jobs != nil {
					close(jobs)
				}
			}
		case s, ok := <-audio:
			if !ok {
				if results != nil || completed != queued {
					return errors.New("speech synthesis failed")
				}
				audio = nil
				continue
			}
			if s.Terminated {
				completed++
				continue
			}
			n := outBytes + len(s.Audio)
			if n > 48000*maxSeconds {
				return errors.New("speech duration exceeded")
			}
			if err := reserve((inBytes+3839)/3840, (n+5759)/5760); err != nil {
				return err
			}
			if err := send(client, s); err != nil {
				return err
			}
			outBytes = n
		}
	}
	return send(client, map[string]bool{"finished": true})
}
