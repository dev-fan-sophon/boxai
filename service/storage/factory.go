package storage

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"
	"sync"

	"github.com/dev-fan-sophon/boxai/common"
)

var (
	defaultMu    sync.Mutex
	defaultStore AssetStore
)

// LocalRoot returns the root directory used by the local filesystem backend.
func LocalRoot() string {
	root := common.GetEnvOrDefaultString("PLAYGROUND_ASSETS_DIR", "")
	if root == "" {
		root = filepath.Join("data", "playground-assets")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return root
	}
	return abs
}

// Default returns the process-wide asset store selected by STORAGE_BACKEND.
// Unknown or misconfigured backends return a store whose operations fail
// explicitly, rather than silently changing persistence or panicking at boot.
func Default() AssetStore {
	defaultMu.Lock()
	defer defaultMu.Unlock()
	if defaultStore == nil {
		defaultStore = build()
	}
	return defaultStore
}

// NewLocalStore builds a local filesystem store rooted at root. Used by the
// backfill tool to read legacy local objects regardless of STORAGE_BACKEND.
func NewLocalStore(root string) AssetStore {
	return newLocalStore(root)
}

// NewR2Store builds a Cloudflare R2 store from the R2_* environment variables.
// Used by the backfill tool as the migration target.
func NewR2Store() (AssetStore, error) {
	return newR2Store()
}

// ForBackend resolves the backend recorded with a persisted object. An empty
// backend is a legacy-local row and must remain local after a default change.
func ForBackend(backend string) (AssetStore, error) {
	switch strings.ToLower(strings.TrimSpace(backend)) {
	case "", "local":
		return NewLocalStore(LocalRoot()), nil
	case "r2", "s3":
		return NewR2Store()
	case "ovh":
		return newOVHStore()
	default:
		return nil, fmt.Errorf("storage: unsupported backend %q", backend)
	}
}

type writeBackendKey struct{}

// WithWriteBackend makes ForWrite place new objects created under ctx on
// backend. Ebox sets "ovh" so its files live in OVH Object Storage while the
// main site keeps STORAGE_BACKEND.
func WithWriteBackend(ctx context.Context, backend string) context.Context {
	return context.WithValue(ctx, writeBackendKey{}, backend)
}

// ForWrite returns the store for new objects created under ctx: the backend
// chosen with WithWriteBackend, else Default. A misconfigured backend fails
// closed instead of silently writing elsewhere.
func ForWrite(ctx context.Context) AssetStore {
	backend, _ := ctx.Value(writeBackendKey{}).(string)
	if backend == "" {
		return Default()
	}
	store, err := ForBackend(backend)
	if err != nil {
		return &unavailableStore{backend: backend, err: err}
	}
	return store
}

// Reset clears the cached default store. Intended for tests that mutate
// storage-related environment variables.
func Reset() {
	defaultMu.Lock()
	defaultStore = nil
	defaultMu.Unlock()
}

func build() AssetStore {
	backend := common.GetEnvOrDefaultString("STORAGE_BACKEND", "local")
	switch backend {
	case "r2", "s3":
		s, err := newR2Store()
		if err != nil {
			return &unavailableStore{backend: backend, err: err}
		}
		return s
	case "local", "":
		return newLocalStore(LocalRoot())
	default:
		return &unavailableStore{backend: backend, err: fmt.Errorf("storage: unsupported backend %q", backend)}
	}
}
