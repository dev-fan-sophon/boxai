package soniox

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

func socketServer(t *testing.T, serve func(*websocket.Conn, *http.Request)) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var up websocket.Upgrader
		ws, err := up.Upgrade(w, r, nil)
		if !assert.NoError(t, err) {
			return
		}
		defer ws.Close()
		ws.SetReadDeadline(time.Now().Add(5 * time.Second))
		serve(ws, r)
	}))
	t.Cleanup(server.Close)
	return "ws" + server.URL[4:]
}

func TestInterpreterStreamsFinalTranslationsInOrder(t *testing.T) {
	s := NewSession("channel-key")
	s.sttURL = socketServer(t, func(ws *websocket.Conn, r *http.Request) {
		assert.Equal(t, "Bearer channel-key", r.Header.Get("Authorization"))
		_, cfg, err := ws.ReadMessage()
		if !assert.NoError(t, err) {
			return
		}
		assert.JSONEq(t, `{"model":"stt-rt-v5","translation":{"type":"two_way","language_a":"zh","language_b":"vi"},"audio_format":"pcm_s16le","sample_rate":16000,"num_channels":1,"enable_language_identification":true,"enable_endpoint_detection":true}`, string(cfg))
		for _, size := range []int{3838, 4, 0} {
			_, data, err := ws.ReadMessage()
			if !assert.NoError(t, err) {
				return
			}
			assert.Len(t, data, size)
		}
		assert.NoError(t, ws.WriteMessage(1, []byte(`{"tokens":[{"text":"错","is_final":false,"translation_status":"translation","language":"zh"},{"text":"Xin chào","is_final":true,"translation_status":"original","speaker":"1"},{"text":"你好","is_final":true,"translation_status":"translation","language":"zh"},{"text":"Chào","is_final":true,"translation_status":"translation","language":"vi"}],"finished":true}`)))
	})
	s.ttsURL = socketServer(t, func(ws *websocket.Conn, r *http.Request) {
		assert.Equal(t, "Bearer channel-key", r.Header.Get("Authorization"))
		for _, item := range []struct{ id, lang, text string }{{"1", "zh", "你好"}, {"2", "vi", "Chào"}} {
			_, cfg, err := ws.ReadMessage()
			if !assert.NoError(t, err) {
				return
			}
			assert.JSONEq(t, `{"stream_id":"`+item.id+`","language":"`+item.lang+`","voice":"Daniel","model":"tts-rt-v2","audio_format":"pcm_s16le","sample_rate":24000}`, string(cfg))
			_, text, err := ws.ReadMessage()
			if !assert.NoError(t, err) {
				return
			}
			assert.JSONEq(t, `{"stream_id":"`+item.id+`","text":"`+item.text+`","text_end":true}`, string(text))
			assert.NoError(t, send(ws, speech{ID: item.id, Audio: make([]byte, 2880), End: true}))
			assert.NoError(t, send(ws, speech{ID: item.id, Terminated: true}))
		}
	})
	done := make(chan error, 1)
	url := socketServer(t, func(ws *websocket.Conn, r *http.Request) {
		done <- s.Stream(r.Context(), ws, func(in, out int) error {
			if in > 2 || out > 1 {
				return errors.New("over budget")
			}
			return nil
		})
	})
	w, _, err := websocket.DefaultDialer.Dial(url, nil)
	require.NoError(t, err)
	defer w.Close()
	w.SetReadDeadline(time.Now().Add(5 * time.Second))
	require.NoError(t, w.WriteMessage(1, []byte(`{"translation":{"type":"two_way","language_a":"zh","language_b":"vi"},"voice":"Daniel","api_key":"wrong","model":"wrong","sample_rate":1}`)))
	_, b, err := w.ReadMessage()
	require.NoError(t, err)
	require.JSONEq(t, `{"ready":true}`, string(b))
	for _, n := range []int{3838, 4, 0} {
		require.NoError(t, w.WriteMessage(2, make([]byte, n)))
	}
	_, b, err = w.ReadMessage()
	require.NoError(t, err)
	assert.Contains(t, string(b), `"speaker":"1"`)
	assert.NotContains(t, string(b), "finished")
	for _, lang := range []string{"zh", "vi"} {
		_, b, err = w.ReadMessage()
		require.NoError(t, err)
		var chunk speech
		require.NoError(t, common.Unmarshal(b, &chunk))
		assert.Equal(t, lang, chunk.Language)
		assert.Len(t, chunk.Audio, 2880)
		assert.True(t, chunk.End)
	}
	_, b, err = w.ReadMessage()
	require.NoError(t, err)
	assert.JSONEq(t, `{"finished":true}`, string(b))
	require.NoError(t, <-done)
	assert.Equal(t, 2, s.Usage.InputTokenDetails.AudioTokens)
	assert.Equal(t, 1, s.Usage.OutputTokenDetails.AudioTokens)
}

func TestDeniedInputIsNeitherForwardedNorBilled(t *testing.T) {
	s := NewSession("key")
	upstreamDone := make(chan struct{})
	s.sttURL = socketServer(t, func(ws *websocket.Conn, r *http.Request) {
		defer close(upstreamDone)
		_, _, err := ws.ReadMessage()
		if !assert.NoError(t, err) {
			return
		}
		_, audio, err := ws.ReadMessage()
		assert.NoError(t, err)
		assert.Len(t, audio, 3840)
		_, _, err = ws.ReadMessage()
		assert.Error(t, err)
	})
	denied := errors.New("quota exhausted")
	done := make(chan error, 1)
	url := socketServer(t, func(ws *websocket.Conn, r *http.Request) {
		done <- s.Stream(r.Context(), ws, func(in, out int) error {
			if in > 1 {
				return denied
			}
			return nil
		})
	})
	w, _, err := websocket.DefaultDialer.Dial(url, nil)
	require.NoError(t, err)
	defer w.Close()
	require.NoError(t, w.WriteMessage(websocket.TextMessage, []byte(`{}`)))
	require.NoError(t, w.WriteMessage(websocket.BinaryMessage, make([]byte, 3840)))
	require.NoError(t, w.WriteMessage(websocket.BinaryMessage, []byte{0, 0}))
	require.ErrorIs(t, <-done, denied)
	<-upstreamDone
	assert.Equal(t, 1, s.Usage.TotalTokens)
	assert.Zero(t, s.Usage.OutputTokens)
}
