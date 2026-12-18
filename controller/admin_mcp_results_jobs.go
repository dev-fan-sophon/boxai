package controller

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
)

var (
	adminMCPWorkers = make(chan struct{}, 8)
	adminMCPCancels sync.Map // job ID -> context.CancelFunc; state lives in the database
)

func adminMCPStartJob(c *gin.Context, op adminMCPOperation, args map[string]any) map[string]any {
	if op.Risk != adminMCPRiskRead || op.Tool != adminMCPToolRead || !adminMCPCanUse(c, op) {
		return adminMCPToolResult("Only authorized read operations can run asynchronously", true)
	}
	job := newAdminMCPResult(c, op, "job", "running")
	encoded, err := common.Marshal(args)
	var snapshot map[string]any
	if err != nil || len(encoded) > adminMCPMaxBodyBytes || common.Unmarshal(encoded, &snapshot) != nil {
		return adminMCPToolResult("Invalid job arguments", true)
	}
	select {
	case adminMCPWorkers <- struct{}{}:
	default:
		return adminMCPToolResult("All read workers are busy", true)
	}
	if err := job.SaveTemporary(encoded, nil); err != nil {
		<-adminMCPWorkers
		return adminMCPToolResult("Could not save the read job", true)
	}
	// Outlive the initiating HTTP request without retaining its body or token.
	ctx, cancel := context.WithTimeout(context.Background(), adminMCPCallTimeout)
	worker := c.Copy()
	worker.Request = c.Request.Clone(ctx)
	worker.Request.Body = http.NoBody
	worker.Request.Header.Del("Authorization")
	worker.Request.Header.Del("Cookie")
	worker.Set("admin_mcp_async", true)
	adminMCPCancels.Store(job.ID, cancel)
	go func() {
		defer func() {
			adminMCPCancels.Delete(job.ID)
			cancel()
			<-adminMCPWorkers
		}()
		state := "failed"
		var output []byte
		defer func() {
			if recover() != nil || ctx.Err() != nil {
				state, output = "failed", nil
			}
			if _, err := job.Finish(state, output); err != nil {
				common.SysError("admin mcp: could not finish job " + job.ID)
			}
		}()
		response := runAdminMCPOperation(worker, op.Tool, op, snapshot, "")
		raw, _ := worker.Get("admin_mcp_output")
		output, _ = raw.([]byte)
		if output == nil {
			// Errors before dispatch (such as an expired secret reference).
			output, _ = common.Marshal(response)
		} else if response["isError"] == false {
			state = "completed"
		}
	}()
	return adminMCPToolResult(gin.H{"job_id": job.ID, "status": job.State, "operation": op.Name, "expires_at": job.ExpiresAt}, false)
}

func adminMCPJobAction(c *gin.Context, args map[string]any) map[string]any {
	id := anyString(args["job_id"])
	user, grant := c.GetInt("id"), c.GetInt("admin_mcp_grant_id")
	job, err := model.GetAdminMCPResult(id, user, grant, false)
	if err != nil {
		return adminMCPToolResult("Job unavailable or expired", true)
	}
	op, allowed := adminMCPResultOperation(c, job)
	if !allowed {
		return adminMCPToolResult("Job unavailable or expired", true)
	}
	action := anyString(args["action"])
	// Never replay jobs on restart. An orphan remains running only until its
	// original deadline, after which only an explicit read retry can restart it.
	stale := job.State == "running" && time.Now().After(time.Unix(job.CreatedAt, 0).Add(adminMCPCallTimeout+time.Second))
	if stale || (action == "cancel" && job.State == "running") {
		state := "cancelled"
		if stale {
			state = "failed"
		}
		changed, err := job.Finish(state, nil)
		if err != nil {
			return adminMCPToolResult("Could not update job", true)
		}
		if changed {
			if cancel, ok := adminMCPCancels.Load(job.ID); ok {
				cancel.(context.CancelFunc)()
			}
			job.State = state
		} else {
			return adminMCPToolResult("Job changed; check status again", true)
		}
	}
	switch action {
	case "retry":
		if job.Kind != "job" || (job.State != "failed" && job.State != "cancelled") || op.Risk != adminMCPRiskRead {
			return adminMCPToolResult("Only failed or cancelled read jobs can be retried", true)
		}
		raw, err := job.Open(true)
		var original map[string]any
		if err != nil || common.Unmarshal(raw, &original) != nil {
			return adminMCPToolResult("Job arguments unavailable", true)
		}
		return adminMCPStartJob(c, op, original)
	case "", "status", "cancel":
	default:
		return adminMCPToolResult("Use status, cancel or retry", true)
	}
	result := gin.H{"job_id": job.ID, "status": job.State, "operation": job.Operation, "expires_at": job.ExpiresAt}
	if job.State == "failed" && len(job.Payload) == 0 {
		result["error"] = "Read interrupted or timed out"
	}
	if len(job.Payload) == 0 || action == "cancel" {
		return adminMCPToolResult(result, job.State == "failed")
	}
	data, err := job.Open(false)
	if err != nil {
		return adminMCPToolResult("Job result unavailable", true)
	}
	if job.Kind == "page" || len(data) > adminMCPMaxResult-1024 || args["offset"] != nil || args["limit"] != nil {
		offset, limit := 0, adminMCPPageLimit
		if v, ok := args["offset"]; ok {
			offset = anyInt(v, -1)
		}
		if v, ok := args["limit"]; ok {
			limit = anyInt(v, -1)
		}
		return adminMCPResultPage(job, data, offset, limit)
	}
	result["result"] = json.RawMessage(data)
	return adminMCPToolResult(result, job.State == "failed")
}
