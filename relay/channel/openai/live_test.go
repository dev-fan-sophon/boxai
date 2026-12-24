package openai

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func liveSocket(t *testing.T, serve func(*websocket.Conn, *http.Request)) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var up websocket.Upgrader
		ws, err := up.Upgrade(w, r, nil)
		if !assert.NoError(t, err) {
			return
		}
		defer ws.Close()
		_ = ws.SetReadDeadline(time.Now().Add(8 * time.Second))
		serve(ws, r)
	}))
	t.Cleanup(server.Close)
	return "ws" + server.URL[4:]
}

func openLive(t *testing.T, session *LiveSession, reserve func(int) error) (*websocket.Conn, chan error) {
	t.Helper()
	done := make(chan error, 1)
	url := liveSocket(t, func(ws *websocket.Conn, r *http.Request) { done <- session.Stream(r.Context(), ws, reserve) })
	client, _, err := websocket.DefaultDialer.Dial(url, nil)
	require.NoError(t, err)
	t.Cleanup(func() { client.Close() })
	return client, done
}

func write(t *testing.T, ws *websocket.Conn, message string) {
	t.Helper()
	require.NoError(t, ws.WriteMessage(websocket.TextMessage, []byte(message)))
}

func TestLiveSessionPinsConfigurationAndBillsReportedSeconds(t *testing.T) {
	session := &LiveSession{Key: "channel-key", Model: "gpt-live-1.2"}
	session.URL = liveSocket(t, func(ws *websocket.Conn, r *http.Request) {
		assert.Equal(t, "Bearer channel-key", r.Header.Get("Authorization"))
		_, start, err := ws.ReadMessage()
		if !assert.NoError(t, err) {
			return
		}
		assert.JSONEq(t, `{"type":"session.start","session":{"model":"gpt-live-1.2","store":false,"instructions":"hi","delegation":{"type":"client"}}}`, string(start))
		assert.NoError(t, liveWrite(ws, []byte(`{"type":"session.started"}`)))
		assert.NoError(t, liveWrite(ws, []byte(`{"type":"session.usage.updated","usage":{"seconds":12}}`)))
		// The client leaves without closing: the relay asks for the final usage itself.
		_, last, err := ws.ReadMessage()
		if !assert.NoError(t, err) {
			return
		}
		assert.JSONEq(t, `{"type":"session.close"}`, string(last))
		assert.NoError(t, liveWrite(ws, []byte(`{"type":"session.closed","usage":{"seconds":15}}`)))
	})
	client, done := openLive(t, session, func(int) error { return nil })
	write(t, client, `{"type":"session.start","session":{"model":"another","store":true,"instructions":"hi","delegation":{"type":"client"},"triggers":[{}]}}`)
	for _, want := range []string{"session.started", "session.usage.updated"} {
		_, message, err := client.ReadMessage()
		require.NoError(t, err)
		assert.Contains(t, string(message), want)
	}
	client.Close()
	require.NoError(t, <-done)
	// 15 seconds in 120 ms units.
	assert.Equal(t, 125, session.Usage.InputTokenDetails.AudioTokens)
	assert.Equal(t, 125, session.Usage.TotalTokens)
}

func TestLiveSessionRefusesUnmeteredWork(t *testing.T) {
	for name, start := range map[string]string{
		"responses delegation": `{"type":"session.start","session":{"delegation":{"type":"responses"}}}`,
		"decisions delegation": `{"type":"session.start","session":{"delegation":{"type":"decisions"}}}`,
		"another first event":  `{"type":"response.create"}`,
	} {
		t.Run(name, func(t *testing.T) {
			session := &LiveSession{URL: "ws://127.0.0.1:1", Model: "gpt-live-1.2"}
			client, done := openLive(t, session, func(int) error { return nil })
			write(t, client, start)
			require.Error(t, <-done)
			assert.Zero(t, session.Usage.TotalTokens)
		})
	}
}

func TestLiveSessionEndsWhenItCannotBeFunded(t *testing.T) {
	session := &LiveSession{Model: "gpt-live-1.2"}
	session.URL = liveSocket(t, func(ws *websocket.Conn, r *http.Request) {
		_, _, _ = ws.ReadMessage()
		_ = liveWrite(ws, []byte(`{"type":"session.started"}`))
		_, message, _ := ws.ReadMessage()
		var event struct {
			Type string `json:"type"`
		}
		assert.NoError(t, common.Unmarshal(message, &event))
		assert.Equal(t, "session.close", event.Type)
		_ = liveWrite(ws, []byte(`{"type":"session.closed","usage":{"seconds":3}}`))
	})
	denied := errors.New("no balance")
	client, done := openLive(t, session, func(int) error { return denied })
	write(t, client, `{"type":"session.start","session":{}}`)
	require.ErrorIs(t, <-done, denied)
	assert.Equal(t, 25, session.Usage.TotalTokens)
}

func TestLiveURL(t *testing.T) {
	assert.Equal(t, "wss://api.openai.com/v1/live/sessions", LiveURL("https://api.openai.com/"))
	assert.Equal(t, "ws://127.0.0.1:9/v1/live/sessions", LiveURL("http://127.0.0.1:9"))
}
