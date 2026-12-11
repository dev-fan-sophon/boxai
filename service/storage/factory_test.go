package storage

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestForBackendUsesPersistedBackend(t *testing.T) {
	t.Setenv("PLAYGROUND_ASSETS_DIR", t.TempDir())
	store, err := ForBackend("local")
	require.NoError(t, err)
	assert.Equal(t, "local", store.Backend())

	_, err = ForBackend("unknown")
	require.ErrorContains(t, err, "unsupported backend")
}

func TestMisconfiguredDefaultFailsClosed(t *testing.T) {
	t.Setenv("STORAGE_BACKEND", "r2")
	t.Setenv("R2_ENDPOINT", "")
	t.Setenv("PLAYGROUND_ASSETS_DIR", t.TempDir())
	Reset()
	t.Cleanup(Reset)
	store := Default()
	assert.Equal(t, "r2", store.Backend())
	require.Error(t, store.Put(context.Background(), "test", bytes.NewBufferString("data"), 4, "text/plain"))
	_, err := store.Open(context.Background(), "test")
	require.Error(t, err)
	_, err = store.PresignPut(context.Background(), "test", "text/plain", time.Minute)
	require.Error(t, err)
	assert.NotErrorIs(t, err, ErrPresignUnsupported)
}

func TestPersistedLocalBackendIgnoresChangedDefault(t *testing.T) {
	t.Setenv("PLAYGROUND_ASSETS_DIR", t.TempDir())
	store, err := ForBackend("local")
	require.NoError(t, err)
	require.NoError(t, store.Put(context.Background(), "proofs/test.txt", bytes.NewBufferString("proof"), 5, "text/plain"))

	t.Setenv("STORAGE_BACKEND", "r2")
	Reset()
	persistedStore, err := ForBackend("local")
	require.NoError(t, err)
	body, err := persistedStore.Open(context.Background(), "proofs/test.txt")
	require.NoError(t, err)
	defer body.Close()
	data, err := io.ReadAll(body)
	require.NoError(t, err)
	assert.Equal(t, "proof", string(data))

	legacyStore, err := ForBackend("")
	require.NoError(t, err)
	assert.Equal(t, "local", legacyStore.Backend())
}

func TestForWriteRoutesEboxFilesToOVH(t *testing.T) {
	var putPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut {
			putPath = r.URL.Path
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	t.Setenv("PLAYGROUND_ASSETS_DIR", t.TempDir())
	t.Setenv("STORAGE_BACKEND", "local")
	t.Setenv("OVH_S3_ENDPOINT", server.URL)
	t.Setenv("OVH_S3_BUCKET", "ebox-files")
	t.Setenv("OVH_S3_ACCESS_KEY_ID", "key")
	t.Setenv("OVH_S3_SECRET_ACCESS_KEY", "secret")
	Reset()
	t.Cleanup(Reset)

	assert.Equal(t, "local", ForWrite(context.Background()).Backend())

	store := ForWrite(WithWriteBackend(context.Background(), "ovh"))
	require.Equal(t, "ovh", store.Backend())
	require.NoError(t, store.Put(context.Background(), "uploads/9/a.txt", bytes.NewReader([]byte("hi")), 2, "text/plain"))
	assert.Equal(t, "/ebox-files/uploads/9/a.txt", putPath)

	persisted, err := ForBackend("ovh")
	require.NoError(t, err)
	assert.Equal(t, "ovh", persisted.Backend())

	t.Setenv("OVH_S3_ENDPOINT", "")
	broken := ForWrite(WithWriteBackend(context.Background(), "ovh"))
	assert.Equal(t, "ovh", broken.Backend())
	require.Error(t, broken.Put(context.Background(), "uploads/9/b.txt", bytes.NewReader([]byte("hi")), 2, "text/plain"))
}
