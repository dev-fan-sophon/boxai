package controller

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/dev-fan-sophon/boxai/service/authz"
)

// BoxAI Admin MCP is a Streamable HTTP endpoint at /admin-mcp, separate from
// the user MCP at /mcp. It exposes the console's admin API as operations: a
// client finds them with search and docs and runs them with execute_read,
// execute or execute_confirmed. Each operation runs the real console route
// in-process as the authorized administrator, so AdminAuth, RootAuth,
// RequirePermission and the admin audit log apply exactly as in the browser.

const (
	adminMCPServerName    = "boxai-admin"
	adminMCPServerVersion = "1.0.0"
	adminMCPMaxBodyBytes  = 1 << 20
	adminMCPMaxBatch      = 16
	adminMCPCallTimeout   = 120 * time.Second
	adminMCPMaxResult     = 120 << 10
	adminMCPMaxLoggedArgs = 4000
	adminMCPConfirmTTL    = 10 * time.Minute

	adminMCPRiskRead    = "read"
	adminMCPRiskWrite   = "write"
	adminMCPRiskConfirm = "confirm"

	adminMCPToolSearch    = "search"
	adminMCPToolDocs      = "docs"
	adminMCPToolRead      = "execute_read"
	adminMCPToolWrite     = "execute"
	adminMCPToolConfirmed = "execute_confirmed"
	adminMCPToolSecretIn  = "secret_input"
	adminMCPToolReveal    = "secret_reveal"
)

// adminMCPOperation is one console admin route as Admin MCP offers it.
type adminMCPOperation struct {
	Name       string   `json:"name"`
	Method     string   `json:"method"`
	Path       string   `json:"path"`
	Handler    string   `json:"handler"`
	Risk       string   `json:"risk"`
	Role       string   `json:"role"`
	Tool       string   `json:"tool"`
	PathParams []string `json:"path_params,omitempty"`
	// Permission is the RequirePermission the console route enforces, if any.
	Permission *authz.Permission `json:"-"`
}

var (
	adminMCPEngine      *gin.Engine
	adminMCPCatalogOnce sync.Once
	adminMCPCatalog     []adminMCPOperation
	adminMCPCatalogMap  map[string]adminMCPOperation
)

// SetAdminMCPEngine gives Admin MCP the engine whose console routes it runs.
func SetAdminMCPEngine(engine *gin.Engine) {
	adminMCPEngine = engine
}

// adminMCPOperations lists every console route behind AdminAuth or RootAuth.
// It probes each route's handler chain once, on first use.
func adminMCPOperations() ([]adminMCPOperation, map[string]adminMCPOperation) {
	adminMCPCatalogOnce.Do(func() {
		if adminMCPEngine == nil {
			return
		}
		routes := adminMCPEngine.Routes()
		sort.Slice(routes, func(i, j int) bool {
			if routes[i].Path == routes[j].Path {
				return routes[i].Method < routes[j].Method
			}
			return routes[i].Path < routes[j].Path
		})
		var ops []adminMCPOperation
		counts := map[string]int{}
		for _, route := range routes {
			if !strings.HasPrefix(route.Path, "/api/") || strings.HasPrefix(route.Path, "/api/admin-mcp") ||
				strings.HasSuffix(route.Path, "/stream") || route.Method == http.MethodOptions || route.Method == http.MethodHead {
				continue
			}
			role, secure := "", false
			probe := probeAdminMCPRoute(route.Method, route.Path)
			// The compiler may inline these constructors, naming the closure
			// after its caller (router.registerChannelRoutes.AdminAuth.func1).
			for _, name := range probe.Names {
				switch {
				case strings.Contains(name, ".RootAuth."):
					role = "root"
				case strings.Contains(name, ".AdminAuth.") && role == "":
					role = "admin"
				case strings.Contains(name, "SecureVerificationRequired"):
					secure = true
				}
			}
			// Step-up verification needs a browser session; those routes stay
			// in the console.
			if role == "" || secure {
				continue
			}
			op := adminMCPOperation{Method: route.Method, Path: route.Path, Role: role, Handler: route.Handler}
			if probe.Permission {
				op.Permission = &authz.Permission{Resource: probe.Resource, Action: probe.Action}
			}
			for _, segment := range strings.Split(route.Path, "/") {
				if strings.HasPrefix(segment, ":") || strings.HasPrefix(segment, "*") {
					op.PathParams = append(op.PathParams, segment[1:])
				}
			}
			op.Risk = adminMCPRisk(route.Method, route.Path)
			op.Tool = map[string]string{adminMCPRiskRead: adminMCPToolRead, adminMCPRiskWrite: adminMCPToolWrite, adminMCPRiskConfirm: adminMCPToolConfirmed}[op.Risk]
			op.Name = adminMCPHandlerName(route.Handler)
			if op.Name == "" {
				op.Name = adminMCPPathName(route.Method, route.Path)
			}
			counts[op.Name]++
			ops = append(ops, op)
		}
		byName := make(map[string]adminMCPOperation, len(ops))
		for i := range ops {
			if counts[ops[i].Name] > 1 {
				ops[i].Name = adminMCPPathName(ops[i].Method, ops[i].Path)
			}
			byName[ops[i].Name] = ops[i]
		}
		adminMCPCatalog, adminMCPCatalogMap = ops, byName
	})
	return adminMCPCatalog, adminMCPCatalogMap
}

func probeAdminMCPRoute(method, routePath string) *common.AdminMCPRouteProbe {
	segments := strings.Split(routePath, "/")
	for i, segment := range segments {
		if strings.HasPrefix(segment, ":") || strings.HasPrefix(segment, "*") {
			segments[i] = "1"
		}
	}
	probe := &common.AdminMCPRouteProbe{}
	request := httptest.NewRequest(method, strings.Join(segments, "/"), nil)
	request = request.WithContext(common.WithAdminMCPProbe(request.Context(), probe))
	adminMCPEngine.ServeHTTP(httptest.NewRecorder(), request)
	return probe
}

// adminMCPRisk sorts a route into the tool that may run it. Destructive,
// bulk, money and system-wide writes need an explicit confirmation.
func adminMCPRisk(method, routePath string) string {
	lower := strings.ToLower(routePath)
	if method == http.MethodGet {
		// A few console GETs act: they test channels or refresh balances.
		for _, word := range []string{"test", "update_balance", "refresh", "sync", "fix"} {
			if strings.Contains(lower, word) {
				return adminMCPRiskWrite
			}
		}
		return adminMCPRiskRead
	}
	if method == http.MethodDelete {
		return adminMCPRiskConfirm
	}
	for _, word := range []string{"bulk", "batch", "delete", "reset", "quota", "topup", "redemption", "option", "setting", "payment", "subscription", "campaign", "email", "migrate", "restore", "cleanup", "purge", "role", "permission", "multi_key"} {
		if strings.Contains(lower, word) {
			return adminMCPRiskConfirm
		}
	}
	return adminMCPRiskWrite
}

// adminMCPHandlerName names an operation after its controller function, such
// as GetAllChannels; anonymous handlers fall back to the route.
func adminMCPHandlerName(handler string) string {
	short := handler[strings.LastIndex(handler, "/")+1:]
	pkg, fn, ok := strings.Cut(short, ".")
	if !ok || pkg != "controller" || strings.Contains(fn, ".") {
		return ""
	}
	return fn
}

func adminMCPPathName(method, routePath string) string {
	var b strings.Builder
	b.WriteString(strings.ToLower(method))
	lastUnderscore := false
	for _, r := range strings.TrimPrefix(routePath, "/api") {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			lastUnderscore = false
			continue
		}
		if !lastUnderscore {
			b.WriteByte('_')
			lastUnderscore = true
		}
	}
	return strings.TrimSuffix(b.String(), "_")
}

// adminMCPCanUse lists and runs only operations the caller could use in the
// console: the route's role and, when it has one, the same RequirePermission
// check (authz.Can) the REST route applies.
func adminMCPCanUse(c *gin.Context, op adminMCPOperation) bool {
	if op.Role == "root" && c.GetInt("role") < common.RoleRootUser {
		return false
	}
	return op.Permission == nil || authz.Can(c.GetInt("id"), c.GetInt("role"), *op.Permission)
}

// HandleAdminMCP serves the Admin MCP endpoint (Streamable HTTP, stateless).
func HandleAdminMCP(c *gin.Context) {
	if c.Request.Method != http.MethodPost {
		c.Header("Allow", "POST")
		c.AbortWithStatus(http.StatusMethodNotAllowed)
		return
	}
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, adminMCPMaxBodyBytes+1))
	if err != nil {
		writeMCPHTTPError(c, http.StatusBadRequest, -32700, "request body is unreadable")
		return
	}
	if len(body) > adminMCPMaxBodyBytes {
		writeMCPHTTPError(c, http.StatusRequestEntityTooLarge, -32600, "request body is too large")
		return
	}
	body = bytes.TrimSpace(body)
	if len(body) == 0 {
		writeMCPHTTPError(c, http.StatusBadRequest, -32700, "empty body")
		return
	}
	var batch []mcpJSONRPC
	single := body[0] != '['
	if single {
		var msg mcpJSONRPC
		if common.Unmarshal(body, &msg) != nil {
			writeMCPHTTPError(c, http.StatusBadRequest, -32700, "parse error")
			return
		}
		batch = []mcpJSONRPC{msg}
	} else if common.Unmarshal(body, &batch) != nil || len(batch) == 0 || len(batch) > adminMCPMaxBatch {
		writeMCPHTTPError(c, http.StatusBadRequest, -32600, fmt.Sprintf("send JSON-RPC or a batch of 1 to %d messages", adminMCPMaxBatch))
		return
	}
	responses := make([]mcpJSONRPC, 0, len(batch))
	for _, msg := range batch {
		if msg.ID == nil {
			continue
		}
		if msg.JSONRPC != "2.0" || strings.TrimSpace(msg.Method) == "" {
			responses = append(responses, mcpErrorResult(msg.ID, -32600, `jsonrpc must be "2.0" and method is required`))
			continue
		}
		result, rpcErr := dispatchAdminMCP(c, msg.Method, msg.Params)
		if rpcErr != nil {
			responses = append(responses, mcpJSONRPC{JSONRPC: "2.0", ID: msg.ID, Error: rpcErr})
			continue
		}
		responses = append(responses, mcpJSONRPC{JSONRPC: "2.0", ID: msg.ID, Result: result})
	}
	switch {
	case len(responses) == 0:
		c.AbortWithStatus(http.StatusAccepted)
	case single:
		c.JSON(http.StatusOK, responses[0])
	default:
		c.JSON(http.StatusOK, responses)
	}
}

func dispatchAdminMCP(c *gin.Context, method string, params map[string]any) (any, *mcpRPCError) {
	switch method {
	case "initialize":
		version := connectMCPProtocolVersion
		if requested := anyString(params["protocolVersion"]); stringInList(connectMCPSupportedVersions, requested) {
			version = requested
		}
		return map[string]any{
			"protocolVersion": version,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]any{"name": adminMCPServerName, "title": "BoxAI Admin", "version": adminMCPServerVersion},
			"instructions": "BoxAI Admin MCP runs the BoxAI admin console's operations as the signed-in administrator, with that account's permissions. " +
				"Find operations with search (keywords such as channel, user, log, monitor, model, pricing), read docs for one, then run it with the tool docs names: " +
				"execute_read for reads, execute for ordinary writes, execute_confirmed for deletes, bulk, money and system-wide changes. " +
				"execute_confirmed first returns a preview and a confirmation_code; show the preview to the user and call again with the code only after they approve. " +
				"Arguments are {path: {...}, query: {...}, body: {...}} with the same JSON the console sends. Secrets in results are redacted. Every call is logged. " +
				"Never ask the user to paste an API key or password into the chat. Call secret_input instead: the user enters it in a BoxAI dialog and you pass {\"$secret\": secret_ref} wherever the value belongs in args. " +
				"To let the user see a channel key, call secret_reveal and give them the link; the key is never shown to you.",
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": adminMCPTools()}, nil
	case "tools/call":
		return callAdminMCPTool(c, params), nil
	case "resources/list":
		return map[string]any{"resources": []any{}}, nil
	case "resources/templates/list":
		return map[string]any{"resourceTemplates": []any{}}, nil
	case "prompts/list":
		return map[string]any{"prompts": []any{}}, nil
	default:
		return nil, &mcpRPCError{Code: -32601, Message: "method not found: " + method}
	}
}

func adminMCPTools() []map[string]any {
	argsSchema := map[string]any{
		"type":        "object",
		"description": "path: route parameters by name; query: query string values; body: the JSON request body",
		"properties": map[string]any{
			"path":  map[string]any{"type": "object"},
			"query": map[string]any{"type": "object"},
			"body":  map[string]any{},
		},
	}
	nameSchema := map[string]any{"type": "string", "description": "Operation name from search"}
	return []map[string]any{
		mcpTool(adminMCPToolSearch, "Search admin operations", "Find admin console operations you may run, by keywords matched against names and API paths. An empty query lists the first operations.", true,
			mcpObjectSchema(map[string]any{
				"query": map[string]any{"type": "string"},
				"limit": map[string]any{"type": "integer", "minimum": 1, "maximum": 100},
			})),
		mcpTool(adminMCPToolDocs, "Describe an admin operation", "Show an operation's method, path, path parameters, risk and which execute tool runs it.", true,
			mcpObjectSchema(map[string]any{"name": nameSchema}, "name")),
		mcpTool(adminMCPToolRead, "Run a read operation", "Run a read-only admin operation (risk read).", true,
			mcpObjectSchema(map[string]any{"name": nameSchema, "args": argsSchema}, "name")),
		mcpTool(adminMCPToolWrite, "Run a write operation", "Run an ordinary admin write (risk write), such as editing a channel or testing a model.", false,
			mcpObjectSchema(map[string]any{"name": nameSchema, "args": argsSchema}, "name")),
		mcpTool(adminMCPToolConfirmed, "Run a high-risk operation", "Run a delete, bulk, money or system-wide change (risk confirm). Without confirmation_code it only returns a preview and a code; call again with the same name, args and the code after the user approves.", false,
			mcpObjectSchema(map[string]any{
				"name":              nameSchema,
				"args":              argsSchema,
				"confirmation_code": map[string]any{"type": "string"},
			}, "name")),
		mcpTool(adminMCPToolSecretIn, "Ask the admin for a secret", "Get a link where the administrator types an API key, password or other secret into a BoxAI dialog. You receive only secret_ref; put {\"$secret\": secret_ref} where the value belongs in execute args and the server substitutes it. Call again with secret_ref to check whether it was entered. A secret lasts 30 minutes.", false,
			mcpObjectSchema(map[string]any{
				"label":      map[string]any{"type": "string", "description": "What to enter, such as \"OpenAI key for channel deepseek-backup\""},
				"secret_ref": map[string]any{"type": "string", "description": "Check the status of an earlier request"},
			})),
		mcpTool(adminMCPToolReveal, "Show a channel key to the admin", "Get a link where the administrator can view a channel's key after Passkey or 2FA verification. The key is shown only in their browser, never returned to you.", true,
			mcpObjectSchema(map[string]any{"channel_id": map[string]any{"type": "integer", "minimum": 1}}, "channel_id")),
	}
}

func adminMCPToolResult(value any, isError bool) map[string]any {
	text, ok := value.(string)
	if !ok {
		encoded, err := common.Marshal(value)
		if err != nil {
			text, isError = "result could not be encoded", true
		} else {
			text = string(encoded)
		}
	}
	if len(text) > adminMCPMaxResult {
		text = text[:adminMCPMaxResult] + "\n…[truncated: narrow the query with page_size or filters]"
	}
	return map[string]any{"content": []map[string]any{{"type": "text", "text": text}}, "isError": isError}
}

func callAdminMCPTool(c *gin.Context, params map[string]any) map[string]any {
	tool := anyString(params["name"])
	arguments, _ := params["arguments"].(map[string]any)
	if arguments == nil {
		arguments = map[string]any{}
	}
	ops, byName := adminMCPOperations()
	switch tool {
	case adminMCPToolSearch:
		limit := 30
		if n, ok := arguments["limit"].(float64); ok && n >= 1 {
			limit = min(int(n), 100)
		}
		terms := strings.Fields(strings.ToLower(anyString(arguments["query"])))
		matches := []adminMCPOperation{}
		total := 0
		for _, op := range ops {
			if !adminMCPCanUse(c, op) {
				continue
			}
			haystack := strings.ToLower(op.Name + " " + op.Method + " " + op.Path + " " + op.Risk)
			matched := true
			for _, term := range terms {
				if !strings.Contains(haystack, term) {
					matched = false
					break
				}
			}
			if !matched {
				continue
			}
			total++
			if len(matches) < limit {
				matches = append(matches, op)
			}
		}
		return adminMCPToolResult(map[string]any{"total": total, "operations": matches}, false)
	case adminMCPToolSecretIn:
		return adminMCPSecretInput(c, arguments)
	case adminMCPToolReveal:
		channelID, ok := arguments["channel_id"].(float64)
		if !ok || channelID < 1 || channelID != float64(int(channelID)) {
			return adminMCPToolResult("channel_id must be a channel id", true)
		}
		link := fmt.Sprintf("%s/admin/mcp/secret?reveal_channel=%d", publicOrigin(c), int(channelID))
		recordAdminMCPEvent(c, adminMCPToolReveal, "secret.reveal", fmt.Sprintf("channel %d", int(channelID)))
		return adminMCPToolResult(map[string]any{
			"url":  link,
			"next": "Give the user this link. They verify with Passkey or 2FA and see the key in their browser; you will not receive it.",
		}, false)
	case adminMCPToolDocs, adminMCPToolRead, adminMCPToolWrite, adminMCPToolConfirmed:
	default:
		return adminMCPToolResult("unknown tool: "+tool, true)
	}
	op, ok := byName[anyString(arguments["name"])]
	if !ok || !adminMCPCanUse(c, op) {
		return adminMCPToolResult("unknown operation; find one with search", true)
	}
	if tool == adminMCPToolDocs {
		return adminMCPToolResult(map[string]any{
			"operation": op,
			"args": "Pass path parameters in args.path, query values in args.query and the request body in args.body, " +
				"the same JSON the BoxAI admin console sends to " + op.Method + " " + op.Path + ". List endpoints page with query p and page_size.",
		}, false)
	}
	if op.Tool != tool {
		return adminMCPToolResult(fmt.Sprintf("%s is a %s operation; run it with %s", op.Name, op.Risk, op.Tool), true)
	}
	args, _ := arguments["args"].(map[string]any)
	if args == nil {
		args = map[string]any{}
	}
	canonicalArgs, err := common.Marshal(args)
	if err != nil {
		return adminMCPToolResult("args could not be encoded", true)
	}
	grantID := c.GetInt("admin_mcp_grant_id")
	confirmationHash := ""
	if tool == adminMCPToolConfirmed {
		code := anyString(arguments["confirmation_code"])
		if code == "" {
			expiresAt := time.Now().Add(adminMCPConfirmTTL).Unix()
			code, err = service.AdminMCPConfirmationCode(grantID, op.Name, string(canonicalArgs), expiresAt)
			if err != nil {
				return adminMCPToolResult("confirmation is unavailable: "+err.Error(), true)
			}
			return adminMCPToolResult(map[string]any{
				"requires_confirmation": true,
				"operation":             op,
				"args":                  args,
				"confirmation_code":     code,
				"expires_at":            expiresAt,
				"next":                  "Show this change to the user. Only after they approve, call execute_confirmed again with the same name and args and this confirmation_code.",
			}, false)
		}
		if !service.VerifyAdminMCPConfirmationCode(code, grantID, op.Name, string(canonicalArgs)) {
			return adminMCPToolResult("confirmation_code is invalid, expired, or was made for different args; request a new preview", true)
		}
		confirmationHash = service.AdminMCPSecretHash(code)
	}
	return runAdminMCPOperation(c, tool, op, args, confirmationHash)
}

func runAdminMCPOperation(c *gin.Context, tool string, op adminMCPOperation, args map[string]any, confirmationHash string) map[string]any {
	// The log keeps secret references, never the values they stand for.
	loggedArgs, _ := common.Marshal(redactAdminMCPValue("", args))
	if len(loggedArgs) > adminMCPMaxLoggedArgs {
		loggedArgs = loggedArgs[:adminMCPMaxLoggedArgs]
	}
	resolved, err := resolveAdminMCPSecrets(c.GetInt("id"), args)
	if err != nil {
		return adminMCPToolResult(err.Error(), true)
	}
	args, _ = resolved.(map[string]any)
	requestPath, err := adminMCPRequestPath(op, args)
	if err != nil {
		return adminMCPToolResult(err.Error(), true)
	}
	var body io.Reader
	if raw, ok := args["body"]; ok && raw != nil {
		encoded, err := common.Marshal(raw)
		if err != nil {
			return adminMCPToolResult("args.body could not be encoded", true)
		}
		body = bytes.NewReader(encoded)
	}
	call := &model.AdminMCPCall{
		UserID: c.GetInt("id"), Username: c.GetString("username"), GrantID: c.GetInt("admin_mcp_grant_id"),
		ClientName: c.GetString("admin_mcp_client_name"), Tool: tool, Operation: op.Name, Method: op.Method,
		Path: truncateAdminMCP(requestPath, 512), Args: string(loggedArgs), CreatedAt: time.Now().Unix(),
	}
	if confirmationHash != "" {
		call.ConfirmationHash = &confirmationHash
	}
	if err := model.CreateAdminMCPCall(call); err != nil {
		if errors.Is(err, model.ErrAdminMCPConfirmationUsed) {
			return adminMCPToolResult("this confirmation_code was already used; request a new preview", true)
		}
		return adminMCPToolResult("the call could not be logged, so it did not run", true)
	}

	started := time.Now()
	ctx, cancel := context.WithTimeout(common.WithAdminMCPActor(context.Background(), call.UserID), adminMCPCallTimeout)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, op.Method, requestPath, body)
	if err != nil {
		return adminMCPToolResult("invalid request: "+err.Error(), true)
	}
	request.RemoteAddr = c.Request.RemoteAddr
	for _, header := range []string{"X-Forwarded-For", "X-Real-IP", "CF-Connecting-IP", "Accept-Language"} {
		if value := c.GetHeader(header); value != "" {
			request.Header.Set(header, value)
		}
	}
	request.Header.Set("User-Agent", "BoxAI-Admin-MCP/"+adminMCPServerVersion)
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("BoxAI-User", strconv.Itoa(call.UserID))
	recorder := httptest.NewRecorder()
	adminMCPEngine.ServeHTTP(recorder, request)

	var response any
	if common.Unmarshal(recorder.Body.Bytes(), &response) != nil {
		response = truncateAdminMCP(recorder.Body.String(), 2000)
	}
	call.Status = recorder.Code
	call.Success = recorder.Code < http.StatusBadRequest
	if envelope, ok := response.(map[string]any); ok {
		if success, ok := envelope["success"].(bool); ok && !success {
			call.Success = false
		}
		call.Message = truncateAdminMCP(anyString(envelope["message"]), 500)
	}
	call.DurationMs = time.Since(started).Milliseconds()
	if err := model.FinishAdminMCPCall(call); err != nil {
		common.SysError("admin mcp: record call result: " + err.Error())
	}
	return adminMCPToolResult(map[string]any{
		"status":   recorder.Code,
		"success":  call.Success,
		"response": redactAdminMCPValue("", response),
	}, !call.Success)
}

func adminMCPRequestPath(op adminMCPOperation, args map[string]any) (string, error) {
	pathArgs, _ := args["path"].(map[string]any)
	segments := strings.Split(op.Path, "/")
	for i, segment := range segments {
		catchAll := strings.HasPrefix(segment, "*")
		if !catchAll && !strings.HasPrefix(segment, ":") {
			continue
		}
		value := strings.TrimSpace(anyString(pathArgs[segment[1:]]))
		if value == "" {
			return "", fmt.Errorf("args.path.%s is required", segment[1:])
		}
		if catchAll {
			segments[i] = strings.TrimPrefix(value, "/")
			continue
		}
		segments[i] = url.PathEscape(value)
	}
	requestPath := strings.Join(segments, "/")
	query := url.Values{}
	queryArgs, _ := args["query"].(map[string]any)
	for key, value := range queryArgs {
		if list, ok := value.([]any); ok {
			for _, item := range list {
				query.Add(key, anyString(item))
			}
			continue
		}
		query.Set(key, anyString(value))
	}
	if encoded := query.Encode(); encoded != "" {
		requestPath += "?" + encoded
	}
	return requestPath, nil
}

func truncateAdminMCP(value string, limit int) string {
	if len(value) <= limit {
		return value
	}
	return value[:limit]
}

var adminMCPSecretFields = map[string]bool{
	"password": true, "secret": true, "token": true, "access_token": true, "refresh_token": true,
	"api_key": true, "apikey": true, "private_key": true, "client_secret": true, "keys": true,
}

func adminMCPSensitiveName(name string) bool {
	lower := strings.ToLower(name)
	if adminMCPSecretFields[lower] {
		return true
	}
	for _, suffix := range []string{"_secret", "_password", "_api_key", "_private_key", "_access_token", "token", "secret", "password", "privatekey", "apisecret"} {
		if strings.HasSuffix(lower, suffix) {
			return true
		}
	}
	return false
}

// redactAdminMCPValue hides secrets before a result reaches the client or the
// call log: channel keys, passwords, tokens, and option values whose option
// name is secret.
func redactAdminMCPValue(field string, value any) any {
	switch typed := value.(type) {
	case map[string]any:
		optionName, isOption := typed["key"].(string)
		_, hasValue := typed["value"]
		isOption = isOption && hasValue
		out := make(map[string]any, len(typed))
		for key, item := range typed {
			switch {
			case isOption && key == "key":
				out[key] = item
			case isOption && key == "value" && adminMCPSensitiveName(optionName):
				out[key] = redactAdminMCPScalar(item)
			case key == "key" || adminMCPSensitiveName(key):
				out[key] = redactAdminMCPScalar(item)
			default:
				out[key] = redactAdminMCPValue(key, item)
			}
		}
		return out
	case []any:
		out := make([]any, len(typed))
		for i, item := range typed {
			out[i] = redactAdminMCPValue(field, item)
		}
		return out
	default:
		return value
	}
}

func redactAdminMCPScalar(value any) any {
	if text, ok := value.(string); ok && text == "" {
		return text
	}
	if value == nil {
		return nil
	}
	if _, ok := value.(bool); ok {
		return value
	}
	return "[redacted]"
}

// GetAdminMCPGrants lists active Admin MCP grants: the caller's own, or every
// admin's for root.
func GetAdminMCPGrants(c *gin.Context) {
	userID := c.GetInt("id")
	if c.GetInt("role") >= common.RoleRootUser {
		userID = 0
	}
	grants, err := model.ListAdminMCPGrants(userID)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, grants)
}

// RevokeAdminMCPGrant revokes one grant; root may revoke any admin's.
func RevokeAdminMCPGrant(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	userID := c.GetInt("id")
	if c.GetInt("role") >= common.RoleRootUser {
		userID = 0
	}
	revoked, err := model.RevokeAdminMCPGrant(id, userID)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !revoked {
		common.ApiErrorMsg(c, "authorization not found")
		return
	}
	common.ApiSuccess(c, nil)
}

// GetAdminMCPCalls pages the Admin MCP call log.
func GetAdminMCPCalls(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("p", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	page = max(page, 1)
	pageSize = min(max(pageSize, 1), 100)
	userID := c.GetInt("id")
	if c.GetInt("role") >= common.RoleRootUser {
		userID = 0
	}
	calls, total, err := model.ListAdminMCPCalls(userID, page, pageSize)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": calls, "total": total, "page": page, "page_size": pageSize})
}

// resolveAdminMCPSecrets replaces every {"$secret": "sec_…"} in args with the
// value the administrator entered for that request.
func resolveAdminMCPSecrets(userID int, value any) (any, error) {
	switch typed := value.(type) {
	case map[string]any:
		if ref, ok := typed["$secret"].(string); ok && len(typed) == 1 {
			secret, err := service.ResolveAdminMCPSecret(ref, userID)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", ref, err)
			}
			return secret, nil
		}
		out := make(map[string]any, len(typed))
		for key, item := range typed {
			resolved, err := resolveAdminMCPSecrets(userID, item)
			if err != nil {
				return nil, err
			}
			out[key] = resolved
		}
		return out, nil
	case []any:
		out := make([]any, len(typed))
		for i, item := range typed {
			resolved, err := resolveAdminMCPSecrets(userID, item)
			if err != nil {
				return nil, err
			}
			out[i] = resolved
		}
		return out, nil
	default:
		return value, nil
	}
}

func adminMCPSecretInput(c *gin.Context, arguments map[string]any) map[string]any {
	userID := c.GetInt("id")
	if ref := anyString(arguments["secret_ref"]); ref != "" {
		request, err := service.GetAdminMCPSecretRequest(ref, userID)
		if err != nil {
			return adminMCPToolResult(err.Error(), true)
		}
		return adminMCPToolResult(map[string]any{"secret_ref": request.ID, "status": request.Status, "expires_at": request.ExpiresAt}, false)
	}
	label := strings.TrimSpace(anyString(arguments["label"]))
	if label == "" {
		return adminMCPToolResult("label is required: say what the administrator should enter", true)
	}
	request, err := service.CreateAdminMCPSecretRequest(userID, c.GetInt("admin_mcp_grant_id"), c.GetString("admin_mcp_client_name"), label)
	if err != nil {
		return adminMCPToolResult("secret request could not be created", true)
	}
	recordAdminMCPEvent(c, adminMCPToolSecretIn, "secret.input", label)
	return adminMCPToolResult(map[string]any{
		"secret_ref": request.ID,
		"status":     request.Status,
		"url":        publicOrigin(c) + "/admin/mcp/secret?request=" + url.QueryEscape(request.ID),
		"expires_at": request.ExpiresAt,
		"use":        map[string]string{"$secret": request.ID},
		"next":       "Ask the user to open url and enter the value there, never in chat. Check with secret_input {secret_ref}, then pass the use object where the value belongs in execute args.",
	}, false)
}

// recordAdminMCPEvent logs a tool call that runs no console route.
func recordAdminMCPEvent(c *gin.Context, tool, operation, detail string) {
	call := &model.AdminMCPCall{
		UserID: c.GetInt("id"), Username: c.GetString("username"), GrantID: c.GetInt("admin_mcp_grant_id"),
		ClientName: c.GetString("admin_mcp_client_name"), Tool: tool, Operation: operation,
		Args: truncateAdminMCP(detail, adminMCPMaxLoggedArgs), Status: http.StatusOK, Success: true, CreatedAt: time.Now().Unix(),
	}
	if err := model.CreateAdminMCPCall(call); err != nil {
		common.SysError("admin mcp: record call: " + err.Error())
	}
}

// GetAdminMCPSecretRequest shows the console dialog what a client asked for.
func GetAdminMCPSecretRequest(c *gin.Context) {
	request, err := service.GetAdminMCPSecretRequest(c.Param("id"), c.GetInt("id"))
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, request)
}

// SubmitAdminMCPSecret seals the value the administrator typed.
func SubmitAdminMCPSecret(c *gin.Context) {
	var request struct {
		Value string `json:"value"`
	}
	if c.ShouldBindJSON(&request) != nil {
		common.ApiErrorMsg(c, "invalid request")
		return
	}
	if err := service.StoreAdminMCPSecret(c.Param("id"), c.GetInt("id"), request.Value); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	common.ApiSuccess(c, nil)
}
