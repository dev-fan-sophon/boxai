package channel

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	common2 "github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/dto"
	"github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/gin-gonic/gin"
)

const openCodeSessionHeader = "x-opencode-session"

// Session headers OpenCode Go accepts natively or that coding agents send for
// one conversation, checked in order.
var openCodeClientSessionHeaders = []string{
	openCodeSessionHeader,
	"x-claude-code-session-id",
	"session_id",
	"conversation_id",
	"x-session-id",
}

// applyOpenCodeSession gives requests to OpenCode Go the conversation session
// ID and agent user agent it requires; it rejects requests without a session
// with HTTP 400. See https://opencode.ai/docs/console/go/#where-can-i-use-it.
func applyOpenCodeSession(info *common.RelayInfo, c *gin.Context, req *http.Request) {
	baseURL, err := url.Parse(info.ChannelBaseUrl)
	if err != nil {
		return
	}
	host := strings.ToLower(baseURL.Hostname())
	if host != "opencode.ai" && !strings.HasSuffix(host, ".opencode.ai") {
		return
	}
	var client http.Header
	if !info.IsChannelTest && c != nil && c.Request != nil {
		client = c.Request.Header
	}
	if agent := client.Get("User-Agent"); agent != "" {
		req.Header.Set("User-Agent", agent)
	} else {
		req.Header.Set("User-Agent", "BoxAI/1.0 (+https://you-box.com)")
	}
	for _, name := range openCodeClientSessionHeaders {
		if value := strings.TrimSpace(client.Get(name)); value != "" {
			req.Header.Set(openCodeSessionHeader, value)
			return
		}
	}

	// Without a client session, the token and the conversation's opening user
	// message stay the same on every turn, which keeps the ID stable.
	seed := ""
	switch request := info.Request.(type) {
	case *dto.GeneralOpenAIRequest:
		if request.PromptCacheKey != "" {
			req.Header.Set(openCodeSessionHeader, request.PromptCacheKey)
			return
		}
		for i := range request.Messages {
			if request.Messages[i].Role == "user" {
				seed = request.Messages[i].StringContent()
				break
			}
		}
	case *dto.ClaudeRequest:
		for i := range request.Messages {
			if request.Messages[i].Role == "user" {
				seed = request.Messages[i].GetStringContent()
				break
			}
		}
	case *dto.OpenAIResponsesRequest:
		seed = string(request.Input)
		var items []json.RawMessage
		if common2.Unmarshal(request.Input, &items) == nil && len(items) > 0 {
			seed = string(items[0])
		}
	}
	if seed == "" {
		seed = c.GetString(common2.RequestIdKey)
	}
	if len(seed) > 4096 {
		seed = seed[:4096]
	}
	sum := sha256.Sum256([]byte(strconv.Itoa(info.TokenId) + "\x00" + seed))
	req.Header.Set(openCodeSessionHeader, "boxai-"+hex.EncodeToString(sum[:12]))
}
