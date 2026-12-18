package service

import (
	"context"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
)

var eboxHealthClient = &http.Client{
	Timeout: 3 * time.Second,
	// Never forward the internal service secret to a redirect target.
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// EboxWorkspaceHealth returns only a complete set of approved counters. Missing
// configuration, transport failures and incompatible responses all mean unavailable.
func EboxWorkspaceHealth(ctx context.Context, id int) (map[string]int64, bool) {
	secret := strings.TrimSpace(os.Getenv("INTERNAL_SERVICE_SECRET"))
	if id <= 0 || secret == "" {
		return nil, false
	}
	port := strings.TrimSpace(os.Getenv("EBOX_PORT"))
	if port == "" {
		port = "3200"
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		return nil, false
	}
	url := "http://127.0.0.1:" + port + "/internal/workspaces/" + strconv.Itoa(id) + "/health"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, false
	}
	req.Header.Set("X-BoxAI-Internal-Secret", secret)
	resp, err := eboxHealthClient.Do(req)
	if err != nil {
		return nil, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, false
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	var raw map[string]*int64
	if err != nil || len(body) > 4096 || common.Unmarshal(body, &raw) != nil {
		return nil, false
	}
	metrics := make(map[string]int64)
	for _, key := range []string{
		"storage_used_bytes", "storage_limit_bytes", "current_files", "file_versions", "processing_files", "failed_files",
		"active_spaces", "archived_spaces", "threads", "running_threads", "error_threads",
	} {
		value := raw[key]
		if value == nil || *value < 0 || *value > 1<<53-1 {
			return nil, false
		}
		metrics[key] = *value
	}
	return metrics, true
}
