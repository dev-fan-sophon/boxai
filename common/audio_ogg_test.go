package common

import (
	"bytes"
	"encoding/binary"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// buildOggOpusPage constructs one minimal Ogg page. The duration parser only
// reads page headers; payload checksums are irrelevant here.
func buildOggOpusPage(granulePos int64, sequence uint32, packet []byte) []byte {
	segments := (len(packet) + 255) / 255
	lacing := make([]byte, 0, segments+1)
	remaining := len(packet)
	for remaining >= 255 {
		lacing = append(lacing, 255)
		remaining -= 255
	}
	lacing = append(lacing, byte(remaining))

	page := bytes.NewBuffer(nil)
	page.WriteString("OggS")
	page.WriteByte(0) // version
	page.WriteByte(0) // header type
	_ = binary.Write(page, binary.LittleEndian, granulePos)
	_ = binary.Write(page, binary.LittleEndian, uint32(7))
	_ = binary.Write(page, binary.LittleEndian, sequence)
	_ = binary.Write(page, binary.LittleEndian, uint32(0))
	page.WriteByte(byte(len(lacing)))
	page.Write(lacing)
	page.Write(packet)
	return page.Bytes()
}

func TestGetAudioDurationOggOpus(t *testing.T) {
	head := make([]byte, 19)
	copy(head, "OpusHead")
	head[8] = 1 // version
	head[9] = 1 // channel count
	binary.LittleEndian.PutUint16(head[10:12], 312)
	binary.LittleEndian.PutUint32(head[12:16], 48000)

	t.Run("measures samples after pre-skip", func(t *testing.T) {
		stream := bytes.Join([][]byte{
			buildOggOpusPage(0, 0, head),
			buildOggOpusPage(0, 1, []byte("OpusTags")),
			buildOggOpusPage(480000, 2, bytes.Repeat([]byte{1}, 160)),
		}, nil)
		duration, err := GetAudioDuration(t.Context(), bytes.NewReader(stream), ".ogg")
		require.NoError(t, err)
		assert.InDelta(t, 9.9935, duration, 0.001)
	})

	t.Run("accepts opus extension", func(t *testing.T) {
		stream := bytes.Join([][]byte{
			buildOggOpusPage(0, 0, head),
			buildOggOpusPage(96000, 1, []byte("audio")),
		}, nil)
		duration, err := GetAudioDuration(t.Context(), bytes.NewReader(stream), ".opus")
		require.NoError(t, err)
		assert.InDelta(t, 1.9935, duration, 0.001)
	})

	t.Run("rejects non-Opus Ogg instead of returning zero", func(t *testing.T) {
		stream := bytes.Join([][]byte{
			buildOggOpusPage(0, 0, []byte("vorbis header")),
			buildOggOpusPage(12345, 1, []byte("audio")),
		}, nil)
		duration, err := GetAudioDuration(t.Context(), bytes.NewReader(stream), ".ogg")
		require.Error(t, err)
		assert.Zero(t, duration)
	})

	t.Run("rejects zero-length Opus stream", func(t *testing.T) {
		stream := bytes.Join([][]byte{
			buildOggOpusPage(0, 0, head),
			buildOggOpusPage(0, 1, []byte("audio")),
		}, nil)
		duration, err := GetAudioDuration(t.Context(), bytes.NewReader(stream), ".ogg")
		require.Error(t, err)
		assert.Zero(t, duration)
	})
}
