package service

import (
	"bytes"
	"context"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/service/storage"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDetectPlaygroundAssetKind(t *testing.T) {
	kind, err := DetectPlaygroundAssetKind("image/png")
	require.NoError(t, err)
	assert.Equal(t, "image", kind)

	kind, err = DetectPlaygroundAssetKind("application/pdf")
	require.NoError(t, err)
	assert.Equal(t, "document", kind)

	// OOXML documents go through the server-side parse pipeline.
	for _, mimeType := range []string{MimeDocx, MimeXlsx, MimePptx} {
		kind, err = DetectPlaygroundAssetKind(mimeType)
		require.NoError(t, err, mimeType)
		assert.Equal(t, "document", kind)
	}

	// Plain-text formats are private document assets parsed by the gateway.
	for _, mimeType := range []string{
		"text/html",
		"text/plain",
		"text/csv",
		"application/json",
		"application/yaml",
	} {
		kind, err = DetectPlaygroundAssetKind(mimeType)
		require.NoError(t, err, mimeType)
		assert.Equal(t, "document", kind)
	}
}

func TestDetectPlaygroundAssetKindRejectsUnlistedTextMime(t *testing.T) {
	_, err := DetectPlaygroundAssetKind("text/x-arbitrary")
	require.Error(t, err)
	assert.False(t, IsPlaygroundPlainTextMime("text/x-arbitrary"))
}

func TestSniffPlaygroundMimePlainText(t *testing.T) {
	for _, test := range []struct{ name, declared, want string }{
		{"markdown", "text/markdown", "text/markdown"},
		{"csv", "text/csv", "text/csv"},
		{"json", "application/json", "application/json"},
		{"html", "text/html", "text/html"},
	} {
		t.Run(test.name, func(t *testing.T) {
			mimeType, kind, err := SniffPlaygroundMime([]byte("hello, world\r\n"), test.declared)
			require.NoError(t, err)
			assert.Equal(t, test.want, mimeType)
			assert.Equal(t, "document", kind)
		})
	}
	_, _, err := SniffPlaygroundMime([]byte{0xc0, 0xaf, 0x00}, "text/plain")
	assert.Error(t, err)

	// The sniffed header is the first 512 bytes, which can end inside a
	// multi-byte character of a valid Vietnamese document.
	header := []byte(strings.Repeat("a", 511) + "ư")[:512]
	mimeType, kind, err := SniffPlaygroundMime(header, "text/markdown")
	require.NoError(t, err)
	assert.Equal(t, "text/markdown", mimeType)
	assert.Equal(t, "document", kind)
	_, _, err = SniffPlaygroundMime(append([]byte(strings.Repeat("a", 500)), 0xc0, 0xaf, 'a'), "text/plain")
	assert.Error(t, err, "invalid bytes before the cut are still refused")
}

func TestSniffPlaygroundMime_PDF(t *testing.T) {
	pdf := []byte("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\n")
	mimeType, kind, err := SniffPlaygroundMime(pdf, "application/octet-stream")
	require.NoError(t, err)
	assert.Equal(t, "application/pdf", mimeType)
	assert.Equal(t, "document", kind)
}

func TestSniffPlaygroundMime_RejectsDeclaredPDFWithoutMagic(t *testing.T) {
	_, _, err := SniffPlaygroundMime([]byte("plain text body"), "application/pdf")
	assert.Error(t, err)
}

func TestSniffPlaygroundMime_RejectsCoercedExecutable(t *testing.T) {
	// PE/ELF-ish content should not become image/png via declared MIME alone
	// unless sniff is octet-stream AND declared is allowlisted — for binary
	// that DetectContentType marks as application/octet-stream, declared
	// image/png is accepted as fallback. Use content DetectContentType maps
	// to text/plain or application/zip-like without allowlist.
	html := []byte("<!DOCTYPE html><html><script>alert(1)</script></html>")
	_, _, err := SniffPlaygroundMime(html, "image/png")
	// DetectContentType returns text/html — not allowlisted and not octet-stream
	assert.Error(t, err)
}

func TestSniffPlaygroundMime_PNG(t *testing.T) {
	// Minimal PNG header
	png := []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	}
	mimeType, kind, err := SniffPlaygroundMime(png, "application/octet-stream")
	require.NoError(t, err)
	assert.Equal(t, "image", kind)
	assert.Equal(t, "image/png", mimeType)
}

func TestSaveAndResolvePlaygroundAssetFile(t *testing.T) {
	root := t.TempDir()
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", root)
	storage.Reset()
	t.Cleanup(storage.Reset)

	// Real PNG magic so sniff succeeds
	data := []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	}
	key, backend, mimeType, kind, _, err := SavePlaygroundAssetFile(context.Background(), 42, "shot.png", "image/png", bytes.NewReader(data), int64(len(data)))
	require.NoError(t, err)
	assert.Equal(t, "image", kind)
	assert.Equal(t, "image/png", mimeType)
	assert.Equal(t, "local", backend)
	assert.Contains(t, key, "uploads/42/")

	abs, err := ResolvePlaygroundAssetPath(key)
	require.NoError(t, err)
	assert.FileExists(t, abs)

	// Persisted backend selection must survive a process default change.
	t.Setenv("STORAGE_BACKEND", "r2")
	storage.Reset()

	// Content is served through the store; local backend streams (no presign).
	redirect, body, err := OpenPlaygroundAssetContent(context.Background(), "local", key, 0)
	require.NoError(t, err)
	assert.Empty(t, redirect)
	require.NotNil(t, body)
	got, err := io.ReadAll(body)
	require.NoError(t, body.Close())
	require.NoError(t, err)
	assert.Equal(t, data, got)

	_, err = ResolvePlaygroundAssetPath("../etc/passwd")
	assert.Error(t, err)
	_, err = ResolvePlaygroundAssetPath(filepath.Join("..", "x"))
	assert.Error(t, err)

	DeletePlaygroundAssetFile("local", key)
	_, err = os.Stat(abs)
	assert.True(t, os.IsNotExist(err))
}

func TestPublishPlaygroundAssetObjectLocal(t *testing.T) {
	root := t.TempDir()
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", root)
	storage.Reset()
	t.Cleanup(storage.Reset)

	data := []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	}
	key, _, mimeType, _, _, err := SavePlaygroundAssetFile(context.Background(), 7, "shot.png", "image/png", bytes.NewReader(data), int64(len(data)))
	require.NoError(t, err)

	publicKey, publicURL, err := PublishPlaygroundAssetObject(context.Background(), 7, "local", key, mimeType, int64(len(data)))
	require.NoError(t, err)
	assert.True(t, storage.IsPublicKey(publicKey), "public key must use a public prefix: %s", publicKey)
	// local backend has no CDN, so the URL is empty (callers fall back)
	assert.Empty(t, publicURL)

	// the copied object is retrievable at the public key
	_, body, err := OpenPlaygroundAssetContent(context.Background(), "local", publicKey, 0)
	require.NoError(t, err)
	got, err := io.ReadAll(body)
	require.NoError(t, body.Close())
	require.NoError(t, err)
	assert.Equal(t, data, got)

	UnpublishPlaygroundAssetObject(context.Background(), "local", publicKey)
	_, _, err = OpenPlaygroundAssetContent(context.Background(), "local", publicKey, 0)
	assert.Error(t, err)
}

func TestSavePlaygroundAssetFile_SizeLimit(t *testing.T) {
	root := t.TempDir()
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", root)
	storage.Reset()
	t.Cleanup(storage.Reset)
	big := bytes.Repeat([]byte("a"), int(PlaygroundAssetMaxImageBytes)+10)
	_, _, _, _, _, err := SavePlaygroundAssetFile(context.Background(), 1, "big.png", "image/png", bytes.NewReader(big), int64(len(big)))
	assert.Error(t, err)
}

func TestReferenceVideo200MiBBoundary(t *testing.T) {
	root := t.TempDir()
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", root)
	storage.Reset()
	t.Cleanup(storage.Reset)
	f, err := os.CreateTemp(t.TempDir(), "video")
	require.NoError(t, err)
	defer f.Close()
	require.NoError(t, f.Truncate((200<<20)+1))
	_, err = f.WriteAt([]byte{0, 0, 0, 24, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'}, 0)
	require.NoError(t, err)
	for _, tc := range []struct {
		size, declared int64
		accepted       bool
	}{
		{200 << 20, 200 << 20, true},
		{(200 << 20) + 1, (200 << 20) + 1, false},
		{(200 << 20) + 1, -1, false},
	} {
		key, _, _, kind, hash, err := SavePlaygroundAssetFile(context.Background(), 991, "reference.mp4", "video/mp4", io.NewSectionReader(f, 0, tc.size), tc.declared)
		if tc.accepted {
			require.NoError(t, err)
			assert.Equal(t, "video", kind)
			assert.Empty(t, hash)
			stat, err := os.Stat(filepath.Join(root, key))
			require.NoError(t, err)
			assert.Equal(t, tc.size, stat.Size())
		} else {
			require.ErrorContains(t, err, "exceeds size limit")
			assert.Empty(t, key)
		}
	}
	files, err := filepath.Glob(filepath.Join(root, "uploads", "991", "*"))
	require.NoError(t, err)
	assert.Len(t, files, 1)
}

func TestOpenPlaygroundAssetContentNeverPresignRedirects(t *testing.T) {
	root := t.TempDir()
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("PLAYGROUND_ASSETS_DIR", root)
	storage.Reset()
	t.Cleanup(storage.Reset)

	data := []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	}
	key, backend, _, _, _, err := SavePlaygroundAssetFile(context.Background(), 3, "a.png", "image/png", bytes.NewReader(data), int64(len(data)))
	require.NoError(t, err)
	require.Equal(t, "local", backend)

	// Even if the process default becomes r2, opening a local-backed key must
	// stream (empty redirect) — browsers never follow a cross-origin hop.
	t.Setenv("STORAGE_BACKEND", "r2")
	storage.Reset()

	redirect, body, err := OpenPlaygroundAssetContent(context.Background(), "local", key, time.Minute)
	require.NoError(t, err)
	assert.Empty(t, redirect, "private playground assets must not presign-redirect")
	require.NotNil(t, body)
	got, err := io.ReadAll(body)
	require.NoError(t, body.Close())
	require.NoError(t, err)
	assert.Equal(t, data, got)
}
