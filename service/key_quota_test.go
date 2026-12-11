package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// fakeKeyQuotaUpstream answers every official quota endpoint from routes,
// keyed by request path, and points the endpoints at itself.
type fakeKeyQuotaUpstream struct {
	mu     sync.Mutex
	routes map[string]func(w http.ResponseWriter, r *http.Request)
	hits   atomic.Int32
	server *httptest.Server
}

func newFakeKeyQuotaUpstream(t *testing.T) *fakeKeyQuotaUpstream {
	t.Helper()
	fake := &fakeKeyQuotaUpstream{routes: map[string]func(http.ResponseWriter, *http.Request){}}
	fake.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fake.hits.Add(1)
		fake.mu.Lock()
		route := fake.routes[r.URL.Path]
		fake.mu.Unlock()
		if route == nil {
			http.NotFound(w, r)
			return
		}
		route(w, r)
	}))
	previous := [4]string{keyQuotaOpenCodeUsageURL, keyQuotaOllamaBalanceURL, keyQuotaClineAPI, keyQuotaCodexBaseURL}
	keyQuotaOpenCodeUsageURL = fake.server.URL + "/zen/go/v1/usage"
	keyQuotaOllamaBalanceURL = fake.server.URL + "/api/balance"
	keyQuotaClineAPI = fake.server.URL + "/api/v1"
	keyQuotaCodexBaseURL = fake.server.URL
	t.Cleanup(func() {
		fake.server.Close()
		keyQuotaOpenCodeUsageURL, keyQuotaOllamaBalanceURL, keyQuotaClineAPI, keyQuotaCodexBaseURL = previous[0], previous[1], previous[2], previous[3]
	})
	return fake
}

func (f *fakeKeyQuotaUpstream) handle(path string, status int, body string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.routes[path] = func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}
}

func resetKeyQuotaCache(t *testing.T) {
	t.Helper()
	reset := func() {
		keyQuotaCache.Lock()
		keyQuotaCache.views = map[int][]KeyQuotaView{}
		keyQuotaCache.applied = map[[2]int][2]int64{}
		keyQuotaCache.Unlock()
	}
	reset()
	t.Cleanup(reset)
}

func setupKeyQuotaTest(t *testing.T) *gorm.DB {
	t.Helper()
	db := setupChannelSelectAutoGroupsTest(t)
	require.NoError(t, db.AutoMigrate(&model.ChannelKeyQuota{}, &model.RelayAttempt{}, &model.RelayHealthMinute{}))
	useServiceKeyHealth(t)
	resetKeyQuotaCache(t)
	return db
}

func TestKeyQuotaProviderOnlyForOfficialHosts(t *testing.T) {
	ptr := func(s string) *string { return &s }
	for _, tc := range []struct {
		name        string
		channelType int
		baseURL     *string
		want        string
	}{
		{"opencode go", constant.ChannelTypeOpenAI, ptr("https://opencode.ai/inference/go/openai"), KeyQuotaProviderOpenCode},
		{"plain openai", constant.ChannelTypeOpenAI, ptr("https://api.openai.com"), ""},
		{"lookalike opencode host", constant.ChannelTypeOpenAI, ptr("https://opencode.ai.evil.example/v1"), ""},
		{"opencode over http", constant.ChannelTypeOpenAI, ptr("http://opencode.ai/inference/go/openai"), ""},
		{"ollama cloud", constant.ChannelTypeOllama, ptr("https://ollama.com"), KeyQuotaProviderOllama},
		{"self-hosted ollama", constant.ChannelTypeOllama, ptr("http://127.0.0.1:11434"), ""},
		{"cline pass default base", constant.ChannelTypeClinePass, nil, KeyQuotaProviderCline},
		{"cline pass empty base", constant.ChannelTypeClinePass, ptr(""), KeyQuotaProviderCline},
		{"cline pass proxied", constant.ChannelTypeClinePass, ptr("https://cline-proxy.example/api/v1"), ""},
		{"opencode host on wrong type", constant.ChannelTypeOllama, ptr("https://opencode.ai/inference/go/openai"), ""},
		{"codex default base", constant.ChannelTypeCodex, nil, KeyQuotaProviderCodex},
		{"codex official base", constant.ChannelTypeCodex, ptr("https://chatgpt.com"), KeyQuotaProviderCodex},
		{"codex proxied", constant.ChannelTypeCodex, ptr("https://codex-proxy.example"), ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, KeyQuotaProvider(&model.Channel{Type: tc.channelType, BaseURL: tc.baseURL}))
		})
	}
}

func TestRefreshKeyQuotaSendsNoKeyToUnofficialHost(t *testing.T) {
	db := setupKeyQuotaTest(t)
	fake := newFakeKeyQuotaUpstream(t)
	fake.handle("/zen/go/v1/usage", http.StatusOK, `{"usage":{"rolling":{"status":"ok","percent":1}}}`)
	base := "https://my-relay.example/inference/go/openai"
	require.NoError(t, db.Create(&model.Channel{Id: 7201, Type: constant.ChannelTypeOpenAI, Key: "secret", BaseURL: &base, Status: common.ChannelStatusEnabled}).Error)
	channel, err := model.GetChannelById(7201, true)
	require.NoError(t, err)

	read, err := RefreshKeyQuota(context.Background(), channel, 0, true)
	require.ErrorIs(t, err, errKeyQuotaUnsupported)
	assert.False(t, read)
	_, err = RefreshChannelKeyQuotas(context.Background(), channel)
	require.ErrorIs(t, err, errKeyQuotaUnsupported)
	assert.Zero(t, fake.hits.Load())
}

func TestReadKeyQuotaParsesProviderResponses(t *testing.T) {
	resetAt := time.Date(2026, 12, 10, 8, 0, 0, 0, time.UTC)
	reset := resetAt.Format(time.RFC3339)
	for _, tc := range []struct {
		name     string
		provider string
		routes   map[string][2]any // path -> {status, body}
		want     keyQuotaRead
		wantErr  bool
	}{
		{
			name:     "opencode go limits",
			provider: KeyQuotaProviderOpenCode,
			routes:   map[string][2]any{"/zen/go/v1/usage": {200, `{"usage":{"rolling":{"status":"rate-limited","percent":100,"resetsAt":"` + reset + `"},"weekly":{"status":"ok","percent":40,"resetsAt":"` + reset + `"},"monthly":{"status":"ok","percent":12.5}}}`}},
			want: keyQuotaRead{Plan: "OpenCode Go", State: KeyQuotaStateOK, Meters: []KeyQuotaMeter{
				{Name: "five_hour", UsedPercent: 100, RemainingPercent: 0, ResetsAt: resetAt.Unix(), Limited: true},
				{Name: "weekly", UsedPercent: 40, RemainingPercent: 60, ResetsAt: resetAt.Unix()},
				{Name: "monthly", UsedPercent: 12.5, RemainingPercent: 87.5},
			}},
		},
		{
			name:     "opencode without go subscription",
			provider: KeyQuotaProviderOpenCode,
			routes:   map[string][2]any{"/zen/go/v1/usage": {403, `{"type":"EntitlementError"}`}},
			want:     keyQuotaRead{State: KeyQuotaStateNoSubscription},
		},
		{
			name:     "opencode bad key",
			provider: KeyQuotaProviderOpenCode,
			routes:   map[string][2]any{"/zen/go/v1/usage": {401, `unauthorized`}},
			wantErr:  true,
		},
		{
			name:     "ollama included allowance",
			provider: KeyQuotaProviderOllama,
			routes:   map[string][2]any{"/api/balance": {200, `{"included":{"balance_usd":5,"allowance_usd":20,"period":{"from":"2026-12-01T00:00:00Z","until":"` + reset + `"}},"purchased":{"balance_usd":0}}`}},
			want: keyQuotaRead{State: KeyQuotaStateOK,
				Meters:   []KeyQuotaMeter{{Name: "included", UsedPercent: 75, RemainingPercent: 25, ResetsAt: resetAt.Unix()}},
				Balances: []KeyQuotaBalance{{Name: "included", AmountUSD: 5}, {Name: "purchased", AmountUSD: 0}},
			},
		},
		{
			name:     "ollama legacy windows with purchased credit",
			provider: KeyQuotaProviderOllama,
			routes:   map[string][2]any{"/api/balance": {200, `{"included":{"session":{"remaining_percent":0,"resets_at":"` + reset + `"},"weekly":{"remaining_percent":70}},"purchased":{"balance_usd":3.5}}`}},
			want: keyQuotaRead{State: KeyQuotaStateOK, CreditCovers: true,
				Meters: []KeyQuotaMeter{
					{Name: "session", UsedPercent: 100, RemainingPercent: 0, ResetsAt: resetAt.Unix(), Limited: true},
					{Name: "weekly", UsedPercent: 30, RemainingPercent: 70},
				},
				Balances: []KeyQuotaBalance{{Name: "purchased", AmountUSD: 3.5}},
			},
		},
		{
			name:     "cline pass in envelope",
			provider: KeyQuotaProviderCline,
			routes: map[string][2]any{
				"/api/v1/users/me":                   {200, `{"success":true,"data":{"id":"u1","email":"dev@example.com","clineUserId":"cu1"}}`},
				"/api/v1/users/me/plan/usage-limits": {200, `{"success":true,"data":{"limits":[{"type":"weekly","percentUsed":20},{"type":"five_hour","percentUsed":90,"resetsAt":"` + reset + `"}]}}`},
				"/api/v1/users/cu1/balance":          {200, `{"success":true,"data":{"balance":2500000}}`},
			},
			want: keyQuotaRead{Account: "dev@example.com", Plan: "Cline Pass", State: KeyQuotaStateOK,
				Meters: []KeyQuotaMeter{
					{Name: "five_hour", UsedPercent: 90, RemainingPercent: 10, ResetsAt: resetAt.Unix()},
					{Name: "weekly", UsedPercent: 20, RemainingPercent: 80},
				},
				Balances: []KeyQuotaBalance{{Name: "credit", AmountUSD: 2.5}},
			},
		},
		{
			name:     "cline account without plan",
			provider: KeyQuotaProviderCline,
			routes: map[string][2]any{
				"/api/v1/users/me":                   {200, `{"id":"u2","email":"free@example.com"}`},
				"/api/v1/users/me/plan/usage-limits": {404, `{"success":false,"error":"no plan history"}`},
				"/api/v1/users/u2/balance":           {200, `{"balance":"100"}`},
			},
			want: keyQuotaRead{Account: "free@example.com", State: KeyQuotaStateNoSubscription,
				Balances: []KeyQuotaBalance{{Name: "credit", AmountUSD: 0.0001}},
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fake := newFakeKeyQuotaUpstream(t)
			for path, answer := range tc.routes {
				fake.handle(path, answer[0].(int), answer[1].(string))
			}
			got, err := readKeyQuota(context.Background(), fake.server.Client(), tc.provider, "test-key")
			if tc.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestReadOpenCodeQuotaSendsKeyAndSessionHeaders(t *testing.T) {
	fake := newFakeKeyQuotaUpstream(t)
	var header http.Header
	fake.routes["/zen/go/v1/usage"] = func(w http.ResponseWriter, r *http.Request) {
		header = r.Header.Clone()
		_, _ = w.Write([]byte(`{"usage":{"rolling":{"status":"ok","percent":0}}}`))
	}
	_, err := readKeyQuota(context.Background(), fake.server.Client(), KeyQuotaProviderOpenCode, "sk-go")
	require.NoError(t, err)
	assert.Equal(t, "Bearer sk-go", header.Get("Authorization"))
	assert.Equal(t, "boxai-quota", header.Get("x-opencode-session"))
	assert.Contains(t, header.Get("User-Agent"), "BoxAI")
}

// A Codex credential is read like the channel's Codex usage dialog: its
// rate-limit windows become five_hour and weekly meters by window length, and
// usable credits keep a used-up key serving.
func TestReadCodexQuotaMapsRateLimitWindows(t *testing.T) {
	resetAt := time.Date(2026, 12, 10, 8, 0, 0, 0, time.UTC).Unix()
	const credential = `{"access_token":"at-1","account_id":"acct-1","email":"key@example.com","type":"codex"}`
	for _, tc := range []struct {
		name string
		body string
		want keyQuotaRead
	}{
		{
			name: "plus plan with both windows",
			body: `{"plan_type":"plus","email":"user@example.com","rate_limit":{"allowed":true,"limit_reached":false,` +
				`"primary_window":{"used_percent":100,"limit_window_seconds":18000,"reset_at":` + strconv.FormatInt(resetAt, 10) + `},` +
				`"secondary_window":{"used_percent":42.5,"limit_window_seconds":604800,"reset_at":` + strconv.FormatInt(resetAt+86400, 10) + `}},` +
				`"credits":{"has_credits":false,"unlimited":false,"balance":"0"}}`,
			want: keyQuotaRead{Account: "user@example.com", Plan: "Codex plus", State: KeyQuotaStateOK, Meters: []KeyQuotaMeter{
				{Name: "five_hour", UsedPercent: 100, RemainingPercent: 0, ResetsAt: resetAt, Limited: true},
				{Name: "weekly", UsedPercent: 42.5, RemainingPercent: 57.5, ResetsAt: resetAt + 86400},
			}},
		},
		{
			name: "free plan weekly primary window with credits",
			body: `{"rate_limit":{"plan_type":"free","primary_window":{"used_percent":10,"limit_window_seconds":604800,"reset_at":` + strconv.FormatInt(resetAt, 10) + `}},` +
				`"credits":{"has_credits":true,"unlimited":false,"balance":"12.5"}}`,
			want: keyQuotaRead{Account: "key@example.com", Plan: "Codex free", State: KeyQuotaStateOK, CreditCovers: true, Meters: []KeyQuotaMeter{
				{Name: "weekly", UsedPercent: 10, RemainingPercent: 90, ResetsAt: resetAt},
			}},
		},
		{
			name: "credits past their overage limit do not cover",
			body: `{"plan_type":"pro","rate_limit":{"primary_window":{"used_percent":5},"secondary_window":{"used_percent":7}},` +
				`"credits":{"has_credits":true,"unlimited":true,"balance":3,"overage_limit_reached":true}}`,
			want: keyQuotaRead{Account: "key@example.com", Plan: "Codex pro", State: KeyQuotaStateOK, Meters: []KeyQuotaMeter{
				{Name: "five_hour", UsedPercent: 5, RemainingPercent: 95},
				{Name: "weekly", UsedPercent: 7, RemainingPercent: 93},
			}},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fake := newFakeKeyQuotaUpstream(t)
			var header http.Header
			fake.routes["/backend-api/wham/usage"] = func(w http.ResponseWriter, r *http.Request) {
				header = r.Header.Clone()
				_, _ = w.Write([]byte(tc.body))
			}
			got, err := readKeyQuota(context.Background(), fake.server.Client(), KeyQuotaProviderCodex, credential)
			require.NoError(t, err)
			assert.Equal(t, tc.want, got)
			assert.Equal(t, "Bearer at-1", header.Get("Authorization"))
			assert.Equal(t, "acct-1", header.Get("chatgpt-account-id"))
		})
	}

	fake := newFakeKeyQuotaUpstream(t)
	fake.handle("/backend-api/wham/usage", http.StatusUnauthorized, `{"detail":"token expired"}`)
	_, err := readKeyQuota(context.Background(), fake.server.Client(), KeyQuotaProviderCodex, credential)
	assert.Equal(t, http.StatusUnauthorized, httpStatusOf(err), "an expired token is an invalid key")
	_, err = readKeyQuota(context.Background(), fake.server.Client(), KeyQuotaProviderCodex, `{"access_token":"at-1"}`)
	require.Error(t, err, "a credential without an account cannot be read")
}

func TestKeyQuotaRestsExhaustedKeyUntilResetAndAvailableReadClearsIt(t *testing.T) {
	db := setupKeyQuotaTest(t)
	fake := newFakeKeyQuotaUpstream(t)
	base := "https://opencode.ai/inference/go/openai"
	require.NoError(t, db.Create(&model.Channel{
		Id: 7301, Type: constant.ChannelTypeOpenAI, Key: "key-a\nkey-b", BaseURL: &base, Status: common.ChannelStatusEnabled,
		ChannelInfo: model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2},
	}).Error)
	channel, err := model.GetChannelById(7301, true)
	require.NoError(t, err)

	resetAt := time.Now().Add(3 * time.Hour).Truncate(time.Second)
	fake.handle("/zen/go/v1/usage", http.StatusOK, `{"usage":{"rolling":{"status":"ok","percent":30},"weekly":{"status":"rate-limited","percent":100,"resetsAt":"`+resetAt.UTC().Format(time.RFC3339)+`"}}}`)
	read, err := RefreshKeyQuota(context.Background(), channel, 1, true)
	require.NoError(t, err)
	require.True(t, read)

	until, class, resting := keyhealth.Default.RestUntil(7301, 1, "")
	require.True(t, resting)
	assert.Equal(t, keyhealth.ClassQuota, class)
	assert.Equal(t, resetAt.Unix(), until.Unix())
	_, _, otherResting := keyhealth.Default.RestUntil(7301, 0, "")
	assert.False(t, otherResting)

	quotas, summary, err := ChannelKeyQuotas(channel)
	require.NoError(t, err)
	require.Contains(t, quotas, 1)
	assert.Equal(t, resetAt.Unix(), quotas[1].RestUntil)
	require.NotNil(t, summary)
	assert.Equal(t, KeyQuotaSummary{KeyIndex: 1, Meter: "weekly", UsedPercent: 100, RemainingPercent: 0, ResetsAt: resetAt.Unix(), Limited: true}, *summary)
	// OpenCode reports no balances; clients still get a list.
	encoded, err := common.Marshal(quotas[1])
	require.NoError(t, err)
	assert.Contains(t, string(encoded), `"balances":[]`)

	// A read within 30 seconds is skipped, even when asked for by hand.
	read, err = RefreshKeyQuota(context.Background(), channel, 1, true)
	require.NoError(t, err)
	assert.False(t, read)

	// A failed read keeps the last snapshot and the rest.
	require.NoError(t, db.Model(&model.ChannelKeyQuota{}).Where("channel_id = ?", 7301).Update("checked_at", 0).Error)
	fake.handle("/zen/go/v1/usage", http.StatusBadGateway, `upstream down`)
	_, err = RefreshKeyQuota(context.Background(), channel, 1, true)
	require.Error(t, err)
	quotas, _, err = ChannelKeyQuotas(channel)
	require.NoError(t, err)
	assert.Equal(t, KeyQuotaStateError, quotas[1].State)
	assert.Len(t, quotas[1].Meters, 2)
	_, _, resting = keyhealth.Default.RestUntil(7301, 1, "")
	assert.True(t, resting)

	require.NoError(t, db.Model(&model.ChannelKeyQuota{}).Where("channel_id = ?", 7301).Update("checked_at", 0).Error)
	fake.handle("/zen/go/v1/usage", http.StatusOK, `{"usage":{"rolling":{"status":"ok","percent":0},"weekly":{"status":"ok","percent":0}}}`)
	read, err = RefreshKeyQuota(context.Background(), channel, 1, true)
	require.NoError(t, err)
	require.True(t, read)
	_, _, resting = keyhealth.Default.RestUntil(7301, 1, "")
	assert.False(t, resting)
}

func TestRemapChannelKeysMovesKeyQuotaSnapshots(t *testing.T) {
	db := setupKeyQuotaTest(t)
	for index, account := range []string{"zero@example.com", "one@example.com", "two@example.com"} {
		require.NoError(t, db.Create(&model.ChannelKeyQuota{ChannelId: 7401, KeyIndex: index, Provider: KeyQuotaProviderCline, Account: account}).Error)
	}
	require.NoError(t, db.Create(&model.ChannelKeyQuota{ChannelId: 7402, KeyIndex: 0, Account: "other@example.com"}).Error)

	// Key 0 was deleted; keys 1 and 2 moved down.
	RemapChannelKeys(7401, map[int]int{0: -1, 1: 0, 2: 1})

	rows, err := model.GetChannelKeyQuotas(7401)
	require.NoError(t, err)
	require.Len(t, rows, 2)
	assert.Equal(t, 0, rows[0].KeyIndex)
	assert.Equal(t, "one@example.com", rows[0].Account)
	assert.Equal(t, 1, rows[1].KeyIndex)
	assert.Equal(t, "two@example.com", rows[1].Account)

	// Replacing every key drops all snapshots of the channel only.
	RemapChannelKeys(7401, map[int]int{0: model.RelayRemovedKeyIndex, 1: model.RelayRemovedKeyIndex})
	rows, err = model.GetChannelKeyQuotas(7401)
	require.NoError(t, err)
	assert.Empty(t, rows)
	rows, err = model.GetChannelKeyQuotas(7402)
	require.NoError(t, err)
	assert.Len(t, rows, 1)
}
