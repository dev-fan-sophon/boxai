package service

// Key quota: the upstream account, limits and remaining quota of each key of
// channels whose upstream reports them — OpenCode Go, Ollama Cloud, Cline
// Pass and ChatGPT subscriptions (Codex). A background poller reads them, stores the latest snapshot per key in
// channel_key_quotas for every gateway instance, and rests a key whose quota
// is used up through the key health tracker until the quota resets.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/pkg/keyhealth"
)

const (
	KeyQuotaProviderOpenCode = "opencode"
	KeyQuotaProviderOllama   = "ollama"
	KeyQuotaProviderCline    = "cline"
	KeyQuotaProviderCodex    = "codex"
)

// States of a key's last quota read.
const (
	KeyQuotaStateOK             = "ok"
	KeyQuotaStateNoSubscription = "no_subscription"
	KeyQuotaStateInvalidKey     = "invalid_key"
	KeyQuotaStateRateLimited    = "rate_limited"
	KeyQuotaStateError          = "error"
)

const (
	keyQuotaPollInterval = 5 * time.Minute
	// keyQuotaMinInterval is the least time between two reads of one key,
	// so manual refreshes cannot hammer the upstream.
	keyQuotaMinInterval  = 30 * time.Second
	keyQuotaFetchTimeout = 15 * time.Second
	keyQuotaMaxRest      = 31 * 24 * time.Hour
	keyQuotaMaxBackoff   = 6 * time.Hour
	// keyQuotaUnknownReset rests a used-up key whose reset time the upstream
	// did not tell until after the next poll, which renews or ends the rest.
	keyQuotaUnknownReset = 10 * time.Minute
	keyQuotaConcurrency  = 3
)

// The official endpoints, the only hosts keys are ever sent to. Tests point
// them at fake upstreams.
var (
	keyQuotaOpenCodeUsageURL = "https://opencode.ai/zen/go/v1/usage"
	keyQuotaOllamaBalanceURL = "https://ollama.com/api/balance"
	keyQuotaClineAPI         = "https://api.cline.bot/api/v1"
	keyQuotaCodexBaseURL     = "https://chatgpt.com"
)

var errKeyQuotaUnsupported = errors.New("this channel's upstream does not report key quota")

// KeyQuotaMeter is one usage limit of a key. Name is five_hour, weekly,
// monthly, session or included.
type KeyQuotaMeter struct {
	Name             string  `json:"name"`
	UsedPercent      float64 `json:"used_percent"`
	RemainingPercent float64 `json:"remaining_percent"`
	ResetsAt         int64   `json:"resets_at,omitempty"`
	Limited          bool    `json:"limited"`
}

// KeyQuotaBalance is a money balance of the key's account in US dollars.
type KeyQuotaBalance struct {
	Name      string  `json:"name"`
	AmountUSD float64 `json:"amount_usd"`
}

// KeyQuotaView is the latest quota snapshot of one key.
type KeyQuotaView struct {
	Provider  string            `json:"provider"`
	Account   string            `json:"account,omitempty"`
	Plan      string            `json:"plan,omitempty"`
	State     string            `json:"state,omitempty"`
	Error     string            `json:"error,omitempty"`
	Meters    []KeyQuotaMeter   `json:"meters"`
	Balances  []KeyQuotaBalance `json:"balances"`
	FetchedAt int64             `json:"fetched_at,omitempty"`
	CheckedAt int64             `json:"checked_at,omitempty"`
	RestUntil int64             `json:"rest_until,omitempty"`

	rowID       int
	keyIndex    int
	nextFetchAt int64
}

// KeyQuotaSummary is a channel's lowest remaining meter across its keys.
type KeyQuotaSummary struct {
	KeyIndex         int     `json:"key_index"`
	Meter            string  `json:"meter"`
	UsedPercent      float64 `json:"used_percent"`
	RemainingPercent float64 `json:"remaining_percent"`
	ResetsAt         int64   `json:"resets_at,omitempty"`
	Limited          bool    `json:"limited"`
}

// KeyQuotaProvider names the upstream whose key quota a channel reports, or
// returns "" when its base URL is not that upstream's official host.
func KeyQuotaProvider(channel *model.Channel) string {
	if channel == nil {
		return ""
	}
	base := channel.GetBaseURL()
	if base == "" && channel.Type >= 0 && channel.Type < len(constant.ChannelBaseURLs) {
		base = constant.ChannelBaseURLs[channel.Type]
	}
	parsed, err := url.Parse(strings.TrimSpace(base))
	if err != nil || parsed.Scheme != "https" {
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	switch {
	case channel.Type == constant.ChannelTypeOpenAI && isHostOf(host, "opencode.ai"):
		return KeyQuotaProviderOpenCode
	case channel.Type == constant.ChannelTypeOllama && isHostOf(host, "ollama.com"):
		return KeyQuotaProviderOllama
	case channel.Type == constant.ChannelTypeClinePass && isHostOf(host, "cline.bot"):
		return KeyQuotaProviderCline
	case channel.Type == constant.ChannelTypeCodex && isHostOf(host, "chatgpt.com"):
		return KeyQuotaProviderCodex
	}
	return ""
}

func isHostOf(host, domain string) bool {
	return host == domain || strings.HasSuffix(host, "."+domain)
}

// keyQuotaRead is what one upstream read tells about a key.
type keyQuotaRead struct {
	Account  string
	Plan     string
	State    string
	Meters   []KeyQuotaMeter
	Balances []KeyQuotaBalance
	// CreditCovers says purchased credit keeps the key serving after its
	// included quota is used up.
	CreditCovers bool
}

// keyQuotaHTTPError is a non-2xx answer of an upstream quota endpoint.
type keyQuotaHTTPError struct {
	Status     int
	RetryAfter time.Duration
	Message    string
}

func (e *keyQuotaHTTPError) Error() string {
	if e.Message == "" {
		return fmt.Sprintf("upstream answered %d %s", e.Status, http.StatusText(e.Status))
	}
	return fmt.Sprintf("upstream answered %d: %s", e.Status, e.Message)
}

func newKeyQuotaMeter(name string, usedPercent float64, resetsAt string, limited bool) KeyQuotaMeter {
	if math.IsNaN(usedPercent) {
		usedPercent = 0
	}
	used := min(100, max(0, usedPercent))
	meter := KeyQuotaMeter{Name: name, UsedPercent: used, RemainingPercent: 100 - used, Limited: limited || used >= 100}
	if at, err := time.Parse(time.RFC3339, strings.TrimSpace(resetsAt)); err == nil {
		meter.ResetsAt = at.Unix()
	}
	return meter
}

func keyQuotaGet(ctx context.Context, client *http.Client, rawURL, key string, extra http.Header) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	for name, values := range extra {
		req.Header[name] = values
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "BoxAI/1.0 (+https://you-box.com)")
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		httpErr := &keyQuotaHTTPError{Status: res.StatusCode, Message: strings.TrimSpace(string(body))}
		if len(httpErr.Message) > 200 {
			httpErr.Message = strings.ToValidUTF8(httpErr.Message[:200], "")
		}
		if seconds, err := strconv.Atoi(strings.TrimSpace(res.Header.Get("Retry-After"))); err == nil && seconds > 0 {
			httpErr.RetryAfter = time.Duration(seconds) * time.Second
		}
		return nil, httpErr
	}
	return body, nil
}

func httpStatusOf(err error) int {
	var httpErr *keyQuotaHTTPError
	if errors.As(err, &httpErr) {
		return httpErr.Status
	}
	return 0
}

// readOpenCodeQuota reads OpenCode Go's rolling, weekly and monthly limits;
// see https://opencode.ai/docs/console/go#usage. A 403 is an account without
// a Go subscription.
func readOpenCodeQuota(ctx context.Context, client *http.Client, key string) (keyQuotaRead, error) {
	body, err := keyQuotaGet(ctx, client, keyQuotaOpenCodeUsageURL, key, http.Header{http.CanonicalHeaderKey(openCodeQuotaSessionHeader): {"boxai-quota"}})
	if httpStatusOf(err) == http.StatusForbidden {
		return keyQuotaRead{State: KeyQuotaStateNoSubscription}, nil
	}
	if err != nil {
		return keyQuotaRead{}, err
	}
	type window struct {
		Status   string   `json:"status"`
		Percent  *float64 `json:"percent"`
		ResetsAt string   `json:"resetsAt"`
	}
	var payload struct {
		Usage map[string]*window `json:"usage"`
	}
	if err := common.Unmarshal(body, &payload); err != nil {
		return keyQuotaRead{}, fmt.Errorf("read OpenCode usage: %w", err)
	}
	read := keyQuotaRead{Plan: "OpenCode Go", State: KeyQuotaStateOK}
	for _, name := range [][2]string{{"rolling", "five_hour"}, {"weekly", "weekly"}, {"monthly", "monthly"}} {
		usage := payload.Usage[name[0]]
		if usage == nil || usage.Percent == nil {
			continue
		}
		read.Meters = append(read.Meters, newKeyQuotaMeter(name[1], *usage.Percent, usage.ResetsAt, usage.Status == "rate-limited"))
	}
	if len(read.Meters) == 0 {
		return keyQuotaRead{}, errors.New("OpenCode reported no usage limits")
	}
	return read, nil
}

// openCodeQuotaSessionHeader is the session header OpenCode Go requires; see
// relay/channel/opencode_session.go.
const openCodeQuotaSessionHeader = "x-opencode-session"

// readOllamaQuota reads the Ollama Cloud balance, in its current shape with
// an included dollar allowance or its legacy shape with session and weekly
// percentages; see https://docs.ollama.com/api/balance.
func readOllamaQuota(ctx context.Context, client *http.Client, key string) (keyQuotaRead, error) {
	body, err := keyQuotaGet(ctx, client, keyQuotaOllamaBalanceURL, key, nil)
	if err != nil {
		return keyQuotaRead{}, err
	}
	type window struct {
		RemainingPercent *float64 `json:"remaining_percent"`
		ResetsAt         string   `json:"resets_at"`
	}
	var payload struct {
		Included *struct {
			BalanceUSD   *float64 `json:"balance_usd"`
			AllowanceUSD *float64 `json:"allowance_usd"`
			Period       *struct {
				Until string `json:"until"`
			} `json:"period"`
			Session *window `json:"session"`
			Weekly  *window `json:"weekly"`
		} `json:"included"`
		Purchased *struct {
			BalanceUSD *float64 `json:"balance_usd"`
		} `json:"purchased"`
	}
	if err := common.Unmarshal(body, &payload); err != nil {
		return keyQuotaRead{}, fmt.Errorf("read Ollama balance: %w", err)
	}
	read := keyQuotaRead{State: KeyQuotaStateOK}
	if included := payload.Included; included != nil {
		if included.BalanceUSD != nil {
			read.Balances = append(read.Balances, KeyQuotaBalance{Name: "included", AmountUSD: *included.BalanceUSD})
			if included.AllowanceUSD != nil && *included.AllowanceUSD > 0 {
				until := ""
				if included.Period != nil {
					until = included.Period.Until
				}
				used := (*included.AllowanceUSD - *included.BalanceUSD) / *included.AllowanceUSD * 100
				read.Meters = append(read.Meters, newKeyQuotaMeter("included", used, until, *included.BalanceUSD <= 0))
			}
		}
		for _, legacy := range []struct {
			name   string
			window *window
		}{{"session", included.Session}, {"weekly", included.Weekly}} {
			if legacy.window == nil || legacy.window.RemainingPercent == nil {
				continue
			}
			read.Meters = append(read.Meters, newKeyQuotaMeter(legacy.name, 100-*legacy.window.RemainingPercent, legacy.window.ResetsAt, false))
		}
	}
	if payload.Purchased != nil && payload.Purchased.BalanceUSD != nil {
		read.Balances = append(read.Balances, KeyQuotaBalance{Name: "purchased", AmountUSD: *payload.Purchased.BalanceUSD})
		read.CreditCovers = *payload.Purchased.BalanceUSD > 0
	}
	if len(read.Meters) == 0 && len(read.Balances) == 0 {
		return keyQuotaRead{}, errors.New("Ollama reported no balance")
	}
	return read, nil
}

// clineQuotaGet reads a Cline API answer into out, unwrapping its
// {success, error, data} envelope when present.
func clineQuotaGet(ctx context.Context, client *http.Client, key, path string, out any) error {
	body, err := keyQuotaGet(ctx, client, keyQuotaClineAPI+path, key, nil)
	if err != nil {
		return err
	}
	var envelope struct {
		Success *bool           `json:"success"`
		Error   string          `json:"error"`
		Data    json.RawMessage `json:"data"`
	}
	if common.Unmarshal(body, &envelope) == nil {
		if envelope.Success != nil && !*envelope.Success {
			return fmt.Errorf("Cline refused: %s", envelope.Error)
		}
		if envelope.Success != nil || len(envelope.Data) > 0 {
			body = envelope.Data
		}
	}
	return common.Unmarshal(body, out)
}

// readClineQuota reads the Cline account of a key, its Cline Pass 5-hour,
// weekly and monthly limits and its credit balance. A 404 on the limits is
// an account without Cline Pass.
func readClineQuota(ctx context.Context, client *http.Client, key string) (keyQuotaRead, error) {
	var me struct {
		ID          string `json:"id"`
		Email       string `json:"email"`
		ClineUserID string `json:"clineUserId"`
		Subject     string `json:"subject"`
	}
	if err := clineQuotaGet(ctx, client, key, "/users/me", &me); err != nil {
		return keyQuotaRead{}, err
	}
	read := keyQuotaRead{Account: me.Email, State: KeyQuotaStateOK}
	var limits struct {
		Limits []struct {
			Type        string   `json:"type"`
			PercentUsed *float64 `json:"percentUsed"`
			ResetsAt    string   `json:"resetsAt"`
		} `json:"limits"`
	}
	err := clineQuotaGet(ctx, client, key, "/users/me/plan/usage-limits", &limits)
	switch {
	case httpStatusOf(err) == http.StatusNotFound:
		read.State = KeyQuotaStateNoSubscription
	case err != nil:
		return keyQuotaRead{}, err
	default:
		read.Plan = "Cline Pass"
		for _, name := range []string{"five_hour", "weekly", "monthly"} {
			for _, limit := range limits.Limits {
				if limit.Type == name && limit.PercentUsed != nil {
					read.Meters = append(read.Meters, newKeyQuotaMeter(name, *limit.PercentUsed, limit.ResetsAt, false))
					break
				}
			}
		}
	}
	// The balance is extra; the limits stand without it.
	for _, id := range []string{me.ClineUserID, me.Subject, me.ID} {
		if strings.TrimSpace(id) == "" {
			continue
		}
		var balance struct {
			Balance json.RawMessage `json:"balance"`
		}
		if clineQuotaGet(ctx, client, key, "/users/"+url.PathEscape(id)+"/balance", &balance) != nil {
			continue
		}
		// The balance counts millionths of a dollar.
		if micros, err := strconv.ParseFloat(strings.Trim(string(balance.Balance), `"`), 64); err == nil && micros >= 0 {
			read.Balances = append(read.Balances, KeyQuotaBalance{Name: "credit", AmountUSD: micros / 1e6})
		}
		break
	}
	return read, nil
}

// codexQuotaWindow is one rate-limit window of the Codex usage answer.
type codexQuotaWindow struct {
	UsedPercent        *float64 `json:"used_percent"`
	LimitWindowSeconds int64    `json:"limit_window_seconds"`
	ResetAfterSeconds  int64    `json:"reset_after_seconds"`
	ResetAt            int64    `json:"reset_at"`
}

// readCodexQuota reads the ChatGPT subscription usage of a Codex OAuth
// credential from the same endpoint as the channel's Codex usage dialog
// (FetchCodexWhamUsage). Its primary and secondary rate-limit windows become
// five_hour or weekly meters by window length (a window of a day or more is
// weekly; without a length the primary is five_hour, the secondary weekly).
// Codex credits are not dollars, so they are not reported as a balance; they
// only tell whether the account keeps serving after a window is used up.
func readCodexQuota(ctx context.Context, client *http.Client, key string) (keyQuotaRead, error) {
	credential, err := parseCodexOAuthKey(key)
	if err != nil {
		return keyQuotaRead{}, err
	}
	accessToken, accountID := strings.TrimSpace(credential.AccessToken), strings.TrimSpace(credential.AccountID)
	if accessToken == "" || accountID == "" {
		return keyQuotaRead{}, errors.New("codex credential needs access_token and account_id")
	}
	status, body, err := FetchCodexWhamUsage(ctx, client, keyQuotaCodexBaseURL, accessToken, accountID)
	if err != nil {
		return keyQuotaRead{}, err
	}
	if status < 200 || status > 299 {
		message := strings.TrimSpace(string(body))
		if len(message) > 200 {
			message = strings.ToValidUTF8(message[:200], "")
		}
		return keyQuotaRead{}, &keyQuotaHTTPError{Status: status, Message: message}
	}
	var payload struct {
		Email     string `json:"email"`
		PlanType  string `json:"plan_type"`
		RateLimit *struct {
			PlanType        string            `json:"plan_type"`
			PrimaryWindow   *codexQuotaWindow `json:"primary_window"`
			SecondaryWindow *codexQuotaWindow `json:"secondary_window"`
		} `json:"rate_limit"`
		Credits *struct {
			HasCredits          bool            `json:"has_credits"`
			Unlimited           bool            `json:"unlimited"`
			Balance             json.RawMessage `json:"balance"`
			OverageLimitReached bool            `json:"overage_limit_reached"`
		} `json:"credits"`
	}
	if err := common.Unmarshal(body, &payload); err != nil {
		return keyQuotaRead{}, fmt.Errorf("read Codex usage: %w", err)
	}
	read := keyQuotaRead{Account: payload.Email, State: KeyQuotaStateOK}
	if read.Account == "" {
		read.Account = credential.Email
	}
	plan := payload.PlanType
	if payload.RateLimit != nil {
		if plan == "" {
			plan = payload.RateLimit.PlanType
		}
		now := time.Now()
		for index, window := range []*codexQuotaWindow{payload.RateLimit.PrimaryWindow, payload.RateLimit.SecondaryWindow} {
			if window == nil || window.UsedPercent == nil {
				continue
			}
			name := "five_hour"
			if window.LimitWindowSeconds >= 24*60*60 || window.LimitWindowSeconds <= 0 && index == 1 {
				name = "weekly"
			}
			meter := newKeyQuotaMeter(name, *window.UsedPercent, "", false)
			switch {
			case window.ResetAt > 0:
				meter.ResetsAt = window.ResetAt
			case window.ResetAfterSeconds > 0:
				meter.ResetsAt = now.Add(time.Duration(window.ResetAfterSeconds) * time.Second).Unix()
			}
			read.Meters = append(read.Meters, meter)
		}
	}
	read.Plan = "Codex"
	if plan = strings.TrimSpace(plan); plan != "" {
		read.Plan = "Codex " + plan
	}
	if credits := payload.Credits; credits != nil && !credits.OverageLimitReached {
		balance, err := strconv.ParseFloat(strings.Trim(string(credits.Balance), `"`), 64)
		read.CreditCovers = credits.Unlimited || credits.HasCredits && err == nil && balance > 0
	}
	if len(read.Meters) == 0 {
		return keyQuotaRead{}, errors.New("Codex reported no usage limits")
	}
	return read, nil
}

func readKeyQuota(ctx context.Context, client *http.Client, provider, key string) (keyQuotaRead, error) {
	switch provider {
	case KeyQuotaProviderOpenCode:
		return readOpenCodeQuota(ctx, client, key)
	case KeyQuotaProviderOllama:
		return readOllamaQuota(ctx, client, key)
	case KeyQuotaProviderCline:
		return readClineQuota(ctx, client, key)
	case KeyQuotaProviderCodex:
		return readCodexQuota(ctx, client, key)
	}
	return keyQuotaRead{}, errKeyQuotaUnsupported
}

// keyQuotaRestUntil is when a key whose read shows a used-up meter may serve
// again: the latest reset of its used-up meters, capped at keyQuotaMaxRest.
// It is zero when the key may serve now.
func keyQuotaRestUntil(read keyQuotaRead, now time.Time) time.Time {
	if read.State != KeyQuotaStateOK || read.CreditCovers {
		return time.Time{}
	}
	var until time.Time
	for _, meter := range read.Meters {
		if !meter.Limited {
			continue
		}
		reset := time.Unix(meter.ResetsAt, 0)
		if meter.ResetsAt == 0 || !reset.After(now) {
			reset = now.Add(keyQuotaUnknownReset)
		}
		if reset.After(until) {
			until = reset
		}
	}
	if limit := now.Add(keyQuotaMaxRest); until.After(limit) {
		return limit
	}
	return until
}

// RefreshKeyQuota reads the upstream quota of one key when its read is due,
// or for a manual refresh when it was not read in the last 30 seconds, stores
// the snapshot, and rests or frees the key. It reports whether it read; a
// failed read keeps the last good snapshot and returns the read error.
func RefreshKeyQuota(ctx context.Context, channel *model.Channel, keyIndex int, manual bool) (bool, error) {
	provider := KeyQuotaProvider(channel)
	if provider == "" {
		return false, errKeyQuotaUnsupported
	}
	keys := channel.GetKeys()
	if keyIndex < 0 || keyIndex >= len(keys) {
		return false, fmt.Errorf("key index %d out of range", keyIndex)
	}
	now := time.Now()
	next := now.Add(keyQuotaPollInterval + rand.N(time.Minute))
	claimed, err := model.ClaimChannelKeyQuotaFetch(channel.Id, keyIndex, now.Unix(), int64(keyQuotaMinInterval/time.Second), next.Unix(), manual)
	if err != nil || !claimed {
		return false, err
	}
	row := model.ChannelKeyQuota{ChannelId: channel.Id, KeyIndex: keyIndex, Provider: provider, NextFetchAt: next.Unix()}
	setting := channel.GetSetting()
	client, err := GetHttpClientWithProxySettings(setting.Proxy, setting)
	var read keyQuotaRead
	if err == nil {
		fetchCtx, cancel := context.WithTimeout(ctx, keyQuotaFetchTimeout)
		read, err = readKeyQuota(fetchCtx, client, provider, keys[keyIndex])
		cancel()
	}
	if err != nil {
		row.State, row.Error = KeyQuotaStateError, common.LocalLogPreview(err.Error())
		if len(row.Error) > 500 {
			row.Error = strings.ToValidUTF8(row.Error[:500], "")
		}
		var httpErr *keyQuotaHTTPError
		if errors.As(err, &httpErr) {
			switch httpErr.Status {
			case http.StatusUnauthorized:
				row.State = KeyQuotaStateInvalidKey
			case http.StatusTooManyRequests:
				row.State = KeyQuotaStateRateLimited
				if wait := min(httpErr.RetryAfter, keyQuotaMaxBackoff); now.Add(wait).After(next) {
					row.NextFetchAt = now.Add(wait).Unix()
				}
			}
		}
		if saveErr := model.SaveChannelKeyQuotaResult(&row, true); saveErr != nil {
			return true, saveErr
		}
		return true, err
	}
	meters, err := common.Marshal(read.Meters)
	if err != nil {
		return true, err
	}
	balances, err := common.Marshal(read.Balances)
	if err != nil {
		return true, err
	}
	row.Account, row.Plan, row.State = read.Account, read.Plan, read.State
	row.Meters, row.Balances, row.FetchedAt = string(meters), string(balances), now.Unix()
	if until := keyQuotaRestUntil(read, now); !until.IsZero() {
		row.RestUntil = until.Unix()
	}
	if err := model.SaveChannelKeyQuotaResult(&row, false); err != nil {
		return true, err
	}
	applyKeyQuotaRest(row)
	return true, nil
}

// keyQuotaCache holds every stored snapshot for the channel list and monitor
// summaries, and which read (fetch time and rest end) each key's rest was
// last set from.
var keyQuotaCache = struct {
	sync.RWMutex
	views   map[int][]KeyQuotaView
	applied map[[2]int][2]int64
}{views: map[int][]KeyQuotaView{}, applied: map[[2]int][2]int64{}}

// applyKeyQuotaRest rests the key of a snapshot until its quota resets, or
// ends its quota rest when the snapshot shows quota available. Each read is
// applied once, so an administrator's manual clear holds until the next read.
func applyKeyQuotaRest(row model.ChannelKeyQuota) {
	if row.FetchedAt == 0 {
		return
	}
	id := [2]int{row.ChannelId, row.KeyIndex}
	keyQuotaCache.Lock()
	read := [2]int64{row.FetchedAt, row.RestUntil}
	if keyQuotaCache.applied[id] == read {
		keyQuotaCache.Unlock()
		return
	}
	keyQuotaCache.applied[id] = read
	keyQuotaCache.Unlock()
	if row.RestUntil > time.Now().Unix() {
		keyhealth.Default.RestForQuota(row.ChannelId, row.KeyIndex, time.Unix(row.RestUntil, 0), "upstream quota used up")
		return
	}
	keyhealth.Default.ClearQuotaRest(row.ChannelId, row.KeyIndex)
}

func keyQuotaViewOf(row model.ChannelKeyQuota) KeyQuotaView {
	view := KeyQuotaView{
		Provider: row.Provider, Account: row.Account, Plan: row.Plan, State: row.State, Error: row.Error,
		Meters: []KeyQuotaMeter{}, Balances: []KeyQuotaBalance{},
		FetchedAt: row.FetchedAt, CheckedAt: row.CheckedAt, RestUntil: row.RestUntil,
		rowID: row.Id, keyIndex: row.KeyIndex, nextFetchAt: row.NextFetchAt,
	}
	if row.Meters != "" {
		_ = common.UnmarshalJsonStr(row.Meters, &view.Meters)
	}
	if row.Balances != "" {
		_ = common.UnmarshalJsonStr(row.Balances, &view.Balances)
	}
	// An upstream without meters or balances, such as OpenCode's balances,
	// is stored as JSON null; clients read both as lists.
	if view.Meters == nil {
		view.Meters = []KeyQuotaMeter{}
	}
	if view.Balances == nil {
		view.Balances = []KeyQuotaBalance{}
	}
	return view
}

// SyncKeyQuotas loads every stored snapshot into the summary cache and
// applies the rests of reads this instance has not applied yet, so all
// gateway instances rest the same keys.
func SyncKeyQuotas() {
	rows, err := model.GetAllChannelKeyQuotas()
	if err != nil {
		common.SysError("key quota: failed to load snapshots: " + err.Error())
		return
	}
	views := map[int][]KeyQuotaView{}
	for _, row := range rows {
		views[row.ChannelId] = append(views[row.ChannelId], keyQuotaViewOf(row))
		applyKeyQuotaRest(row)
	}
	keyQuotaCache.Lock()
	keyQuotaCache.views = views
	keyQuotaCache.Unlock()
}

// SummarizeKeyQuotas returns the meter with the least quota left across the
// keys, preferring a used-up one, or nil when no key reported a meter.
func SummarizeKeyQuotas(views []KeyQuotaView) *KeyQuotaSummary {
	var lowest *KeyQuotaSummary
	for _, view := range views {
		for _, meter := range view.Meters {
			lower := lowest == nil || meter.RemainingPercent < lowest.RemainingPercent ||
				meter.RemainingPercent == lowest.RemainingPercent && meter.Limited && !lowest.Limited
			if !lower {
				continue
			}
			lowest = &KeyQuotaSummary{
				KeyIndex: view.keyIndex, Meter: meter.Name, UsedPercent: meter.UsedPercent,
				RemainingPercent: meter.RemainingPercent, ResetsAt: meter.ResetsAt, Limited: meter.Limited,
			}
		}
	}
	return lowest
}

// CachedKeyQuotaSummary is the channel's lowest remaining meter as of the
// last sync, for the channel list and monitor.
func CachedKeyQuotaSummary(channelID int) *KeyQuotaSummary {
	keyQuotaCache.RLock()
	defer keyQuotaCache.RUnlock()
	return SummarizeKeyQuotas(keyQuotaCache.views[channelID])
}

// ChannelKeyQuotas returns the stored snapshots of a channel's keys by key
// index and their summary, read from the database for key management.
func ChannelKeyQuotas(channel *model.Channel) (map[int]KeyQuotaView, *KeyQuotaSummary, error) {
	rows, err := model.GetChannelKeyQuotas(channel.Id)
	if err != nil {
		return nil, nil, err
	}
	keyCount := len(channel.GetKeys())
	byIndex := make(map[int]KeyQuotaView, len(rows))
	views := make([]KeyQuotaView, 0, len(rows))
	for _, row := range rows {
		if row.KeyIndex >= keyCount {
			continue
		}
		view := keyQuotaViewOf(row)
		byIndex[row.KeyIndex] = view
		views = append(views, view)
	}
	return byIndex, SummarizeKeyQuotas(views), nil
}

type keyQuotaTarget struct {
	channel  *model.Channel
	keyIndex int
}

// refreshKeyQuotas reads the targets a few at a time and returns how many
// were read.
func refreshKeyQuotas(ctx context.Context, targets []keyQuotaTarget, manual bool) int {
	var read atomic.Int32
	var wg sync.WaitGroup
	slots := make(chan struct{}, keyQuotaConcurrency)
	for _, target := range targets {
		if ctx.Err() != nil {
			break
		}
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer func() { <-slots; wg.Done() }()
			ok, err := RefreshKeyQuota(ctx, target.channel, target.keyIndex, manual)
			if ok {
				read.Add(1)
			}
			if err != nil && !manual {
				common.SysLog(fmt.Sprintf("key quota: channel #%d key %d: %s", target.channel.Id, target.keyIndex, common.LocalLogPreview(err.Error())))
			}
		}()
	}
	wg.Wait()
	return int(read.Load())
}

// RefreshChannelKeyQuotas reads the quota of every enabled key of a channel
// now, skipping keys read in the last 30 seconds, and returns how many it read.
func RefreshChannelKeyQuotas(ctx context.Context, channel *model.Channel) (int, error) {
	if KeyQuotaProvider(channel) == "" {
		return 0, errKeyQuotaUnsupported
	}
	targets := make([]keyQuotaTarget, 0, len(channel.GetKeys()))
	for index := range channel.GetKeys() {
		if keyStoredStatus(channel, index) != common.ChannelStatusEnabled {
			continue
		}
		targets = append(targets, keyQuotaTarget{channel: channel, keyIndex: index})
	}
	read := refreshKeyQuotas(ctx, targets, true)
	SyncKeyQuotas()
	return read, nil
}

// pollKeyQuotas reads the due quota of enabled keys of enabled channels whose
// upstream reports quota, and deletes snapshots of keys that no longer exist
// or whose channel no longer points at a reporting upstream.
func pollKeyQuotas(ctx context.Context) {
	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		common.SysError("key quota: failed to load channels: " + err.Error())
		return
	}
	now := time.Now().Unix()
	nextFetch := map[[2]int]int64{}
	var stale []int
	live := map[[2]int]bool{}
	for _, channel := range channels {
		if KeyQuotaProvider(channel) == "" {
			continue
		}
		for index := range channel.GetKeys() {
			live[[2]int{channel.Id, index}] = true
		}
	}
	keyQuotaCache.RLock()
	for channelID, views := range keyQuotaCache.views {
		for _, view := range views {
			id := [2]int{channelID, view.keyIndex}
			nextFetch[id] = view.nextFetchAt
			if !live[id] {
				stale = append(stale, view.rowID)
				keyhealth.Default.ClearQuotaRest(channelID, view.keyIndex)
			}
		}
	}
	keyQuotaCache.RUnlock()
	if err := model.DeleteChannelKeyQuotas(stale); err != nil {
		common.SysError("key quota: failed to delete stale snapshots: " + err.Error())
	}
	var targets []keyQuotaTarget
	for _, channel := range channels {
		if channel.Status != common.ChannelStatusEnabled || KeyQuotaProvider(channel) == "" {
			continue
		}
		for index := range channel.GetKeys() {
			if keyStoredStatus(channel, index) != common.ChannelStatusEnabled || nextFetch[[2]int{channel.Id, index}] > now {
				continue
			}
			targets = append(targets, keyQuotaTarget{channel: channel, keyIndex: index})
		}
	}
	refreshKeyQuotas(ctx, targets, false)
}

// StartKeyQuotaPoller syncs stored snapshots every minute on every instance;
// the master node also reads each due key, every five minutes per key.
func StartKeyQuotaPoller() {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		if common.IsMasterNode {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
			pollKeyQuotas(ctx)
			cancel()
		}
		SyncKeyQuotas()
		<-ticker.C
	}
}
