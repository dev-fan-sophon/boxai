package controller

import (
	"mime"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
)

const (
	adminMCPStoredLimit = 12 << 20
	adminMCPPageLimit   = 48 << 10
	adminMCPProofPath   = "/api/user/topup/reviews/:id/proof"
)

func newAdminMCPResult(c *gin.Context, op adminMCPOperation, kind, state string) *model.AdminMCPResult {
	return &model.AdminMCPResult{
		UserID: c.GetInt("id"), GrantID: c.GetInt("admin_mcp_grant_id"), Operation: op.Name,
		Method: op.Method, Path: op.Path, Kind: kind, State: state,
	}
}

func adminMCPResultOperation(c *gin.Context, r *model.AdminMCPResult) (adminMCPOperation, bool) {
	_, catalog := adminMCPOperations()
	op, ok := catalog[r.Operation]
	if !ok || c.GetInt("role") < common.RoleAdminUser || op.Path != r.Path || op.Method != r.Method || !adminMCPCanUse(c, op) {
		return op, false
	}
	current := c.Copy()
	current.Set("admin_mcp_scope", r.Scope)
	return op, adminMCPCanUse(current, op)
}

func adminMCPResponse(c *gin.Context, op adminMCPOperation, recorder *httptest.ResponseRecorder, call *model.AdminMCPCall) map[string]any {
	call.Status = recorder.Code
	call.Success = call.Status >= 200 && call.Status < 300
	defer func() {
		if err := model.FinishAdminMCPCall(call); err != nil {
			common.SysError("admin mcp: record call result: " + err.Error())
		}
	}()
	result := gin.H{"status": call.Status, "call_id": call.ID}
	body := recorder.Body.Bytes()
	mediaType, _, _ := mime.ParseMediaType(recorder.Header().Get("Content-Type"))
	proof := op.Path == adminMCPProofPath && (call.Status == http.StatusFound || (call.Success && strings.HasPrefix(mediaType, "image/")))
	var response any
	switch {
	case proof || (call.Success && mediaType == "text/csv"):
		file := newAdminMCPResult(c, op, "csv", "completed")
		if proof {
			// Never return, persist or follow a signed storage redirect. Reopen
			// the proof via its review when the owner visits the private URL.
			file.Kind = "proof"
			path, _, _ := strings.Cut(call.Path, "?")
			id := strings.TrimSuffix(strings.TrimPrefix(path, "/api/user/topup/reviews/"), "/proof")
			n, err := strconv.Atoi(id)
			if err != nil || n <= 0 {
				call.Message = "Invalid proof review identifier"
				break
			}
			body = []byte(id)
		}
		if len(body) > adminMCPStoredLimit || file.SaveTemporary(nil, body) != nil {
			call.Message = "File unavailable; narrow the export or use the console"
			break
		}
		call.Success = true
		result["file"] = gin.H{"kind": file.Kind, "expires_at": file.ExpiresAt, "url": publicOrigin(c) + "/api/admin-mcp/files/" + file.ID}
	case len(body) == 0 && call.Success:
		result["response"] = nil
	case call.Status >= 300 && call.Status < 400:
		call.Message = "Unexpected redirect"
	case len(body) > adminMCPStoredLimit:
		call.Message = "Response too large; narrow the query with filters or page_size"
	case common.Unmarshal(body, &response) != nil:
		call.Message = "Expected a JSON response"
		if !call.Success {
			call.Message = http.StatusText(call.Status)
		}
	default:
		if envelope, ok := response.(map[string]any); ok {
			if success, ok := envelope["success"].(bool); ok && !success {
				call.Success = false
			}
			call.Message = strings.ToValidUTF8(truncateAdminMCP(anyString(envelope["message"]), 500), "")
		}
		result["response"] = redactAdminMCPValue("", response)
	}
	if _, jsonResult := result["response"]; !jsonResult && result["file"] == nil {
		call.Success = false
	}
	result["success"] = call.Success
	state := "completed"
	if !call.Success {
		state = "failed"
		result["error"] = gin.H{"status": call.Status, "message": call.Message, "operation": op.Name}
	}
	encoded, err := common.Marshal(result)
	if err != nil || len(encoded) > adminMCPStoredLimit {
		return adminMCPToolResult(gin.H{"error": "Result exceeds storage limit", "call_id": call.ID, "success": call.Success}, true)
	}
	if c.GetBool("admin_mcp_async") {
		c.Set("admin_mcp_output", encoded)
		return adminMCPToolResult(state, !call.Success)
	}
	if len(encoded) <= adminMCPMaxResult {
		return adminMCPToolResult(string(encoded), !call.Success)
	}
	page := newAdminMCPResult(c, op, "page", state)
	if page.SaveTemporary(nil, encoded) != nil {
		return adminMCPToolResult(gin.H{"error": "Result storage unavailable", "call_id": call.ID, "success": call.Success}, true)
	}
	return adminMCPResultPage(page, encoded, 0, adminMCPPageLimit)
}

// GetAdminMCPFile is mounted behind UserSessionAuth, not AdminAuth: a browser
// navigation cannot supply the latter's BoxAI-User header.
func GetAdminMCPFile(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Referrer-Policy", "no-referrer")
	accessToken, _ := c.Get("use_access_token")
	if c.GetInt("role") < common.RoleAdminUser || accessToken != false || c.GetBool("auth_via_admin_mcp") {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	file, err := model.GetAdminMCPResult(c.Param("id"), c.GetInt("id"), 0, true)
	if err != nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	if _, allowed := adminMCPResultOperation(c, file); !allowed {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	data, err := file.Open(false)
	if err != nil {
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	if file.Kind == "proof" {
		c.Params = gin.Params{{Key: "id", Value: string(data)}}
		GetAdminTopUpProof(c)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="boxai-export.csv"`)
	c.Data(http.StatusOK, "text/csv; charset=utf-8", data)
}

// The envelope is always complete JSON, even for one multi-megabyte scalar.
// Offsets count bytes of the redacted JSON, not bytes of the escaped envelope.
func adminMCPResultPage(r *model.AdminMCPResult, data []byte, offset, limit int) map[string]any {
	if offset < 0 || offset >= len(data) || !utf8.RuneStart(data[offset]) || limit <= 0 {
		return adminMCPToolResult("invalid page offset or limit", true)
	}
	end := min(len(data), offset+min(limit, adminMCPPageLimit))
	for end < len(data) && !utf8.RuneStart(data[end]) {
		end++
	}
	page := gin.H{
		"job_id": r.ID, "status": r.State, "expires_at": r.ExpiresAt, "operation": r.Operation,
		"offset": offset, "total_bytes": len(data), "chunk": string(data[offset:end]),
		"next": "Concatenate chunk strings before parsing JSON. Use execute_read with job_id and offset=next_offset until next_offset is absent.",
	}
	if end < len(data) {
		page["next_offset"] = end
	}
	return adminMCPToolResult(page, r.State == "failed")
}
