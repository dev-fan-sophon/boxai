package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupEmailCampaignControllerTestDB(t *testing.T) {
	t.Helper()
	db := setupModelListControllerTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.UserLifecycle{}, &model.UserTag{}, &model.UserSegment{},
		&model.UserCampaign{}, &model.UserCampaignRecipient{}, &model.EmailSuppression{}))
}

func callUnsubscribeEndpoint(t *testing.T, handler gin.HandlerFunc, method string, token string) map[string]any {
	t.Helper()
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	body := fmt.Sprintf(`{"token":%q}`, token)
	c.Request = httptest.NewRequest(method, "/api/email/unsubscribe", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")
	handler(c)
	var payload map[string]any
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
	if recorder.Code != http.StatusOK {
		payload["status"] = float64(recorder.Code)
	}
	return payload
}

// TestUnsubscribeFlowCannotLiftBounces checks the public unsubscribe contract:
// a signed link unsubscribes and resubscribes its own address, a forged link
// is refused, and resubscribing never lifts a bounce suppression.
func TestUnsubscribeFlowCannotLiftBounces(t *testing.T) {
	setupEmailCampaignControllerTestDB(t)

	token := service.UnsubscribeToken("reader@example.com")
	result := callUnsubscribeEndpoint(t, Unsubscribe, http.MethodPost, token)
	require.Equal(t, true, result["success"], result)
	suppressed, err := model.IsEmailSuppressed("reader@example.com")
	require.NoError(t, err)
	assert.True(t, suppressed)

	result = callUnsubscribeEndpoint(t, Resubscribe, http.MethodPost, token)
	require.Equal(t, true, result["success"], result)
	suppressed, err = model.IsEmailSuppressed("reader@example.com")
	require.NoError(t, err)
	assert.False(t, suppressed)

	require.NoError(t, model.AddEmailSuppression("bounced@example.com", model.SuppressionReasonBounce, "550"))
	result = callUnsubscribeEndpoint(t, Resubscribe, http.MethodPost, service.UnsubscribeToken("bounced@example.com"))
	require.Equal(t, true, result["success"], result)
	suppressed, err = model.IsEmailSuppressed("bounced@example.com")
	require.NoError(t, err)
	assert.True(t, suppressed, "a recipient must not lift a bounce")

	result = callUnsubscribeEndpoint(t, Unsubscribe, http.MethodPost, "cmVhZGVyQGV4YW1wbGUuY29t.forged")
	assert.Equal(t, float64(http.StatusBadRequest), result["status"])
}

// TestResolveCampaignAudienceRejectsOversizeAndCountsExclusions guards the
// audience contract: an audience over the limit is refused instead of being
// silently truncated, and exclusions are counted rather than dropped.
func TestResolveCampaignAudienceRejectsOversizeAndCountsExclusions(t *testing.T) {
	setupEmailCampaignControllerTestDB(t)
	users := []model.User{
		{Id: 1, Username: "an", DisplayName: "An", Email: "an@example.com", Status: common.UserStatusEnabled, Setting: `{"language":"en-US"}`},
		{Id: 2, Username: "dup", Email: "AN@example.com", Status: common.UserStatusEnabled},
		{Id: 3, Username: "bad", Email: "not-an-email", Status: common.UserStatusEnabled},
		{Id: 4, Username: "none", Status: common.UserStatusEnabled},
		{Id: 5, Username: "left", Email: "left@example.com", Status: common.UserStatusEnabled},
	}
	for i := range users {
		users[i].AffCode = fmt.Sprintf("aff%d", users[i].Id)
		require.NoError(t, model.DB.Create(&users[i]).Error)
	}
	require.NoError(t, model.AddEmailSuppression("left@example.com", model.SuppressionReasonUnsubscribe, ""))

	audience, err := resolveCampaignAudience(campaignAudienceRequest{Filter: &model.UserQueryFilter{}})
	require.NoError(t, err)
	assert.Equal(t, map[string]any{"matched": 5, "deliverable": 1, "suppressed": 1, "no_email": 1, "invalid": 1},
		map[string]any(audience.summary()))
	require.Len(t, audience.Recipients, 2)
	assert.Equal(t, "an@example.com", audience.Recipients[0].Email)
	assert.Equal(t, "en", audience.Recipients[0].Locale)
	assert.Equal(t, model.RecipientStatusSkipped, audience.Recipients[1].Status)

	_, err = resolveBulkTargets(nil, &model.UserQueryFilter{}, 0, 4)
	require.ErrorContains(t, err, "more than 4 users")
}
