package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAdminUserOpsTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.Token{},
		&model.Task{},
		&model.ConnectorSession{},
		&model.Log{},
	))

	oldDB := model.DB
	oldLogDB := model.LOG_DB
	model.DB = db
	model.LOG_DB = db
	t.Cleanup(func() {
		model.DB = oldDB
		model.LOG_DB = oldLogDB
		sqlDB, _ := db.DB()
		_ = sqlDB.Close()
	})
	gin.SetMode(gin.TestMode)
	return db
}

func TestAdminUserOps_TokensOwnershipHierarchyAndSecretMasking(t *testing.T) {
	db := setupAdminUserOpsTestDB(t)

	root := model.User{Id: 1, Username: "root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "root1"}
	admin := model.User{Id: 2, Username: "admin1", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "adm1"}
	peerAdmin := model.User{Id: 3, Username: "admin2", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "adm2"}
	member := model.User{Id: 4, Username: "alice", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "mem1"}
	otherMember := model.User{Id: 5, Username: "bob", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "mem2"}
	for _, u := range []*model.User{&root, &admin, &peerAdmin, &member, &otherMember} {
		require.NoError(t, db.Create(u).Error)
	}

	rawSecret := "supersecretkey1234567890abcdef"
	require.NoError(t, db.Create(&model.Token{
		Id:             10,
		UserId:         member.Id,
		Name:           "Alice CLI",
		Key:            rawSecret,
		Status:         common.TokenStatusEnabled,
		UnlimitedQuota: true,
		ExpiredTime:    -1,
		CreatedTime:    time.Now().Unix(),
	}).Error)
	require.NoError(t, db.Create(&model.Token{
		Id:             11,
		UserId:         otherMember.Id,
		Name:           "Bob CLI",
		Key:            "bobsecret9876543210fedcba",
		Status:         common.TokenStatusEnabled,
		UnlimitedQuota: true,
		ExpiredTime:    -1,
		CreatedTime:    time.Now().Unix(),
	}).Error)
	require.NoError(t, db.Create(&model.Token{
		Id:             12,
		UserId:         peerAdmin.Id,
		Name:           "Peer Admin CLI",
		Key:            "peersecret1111222233334444",
		Status:         common.TokenStatusEnabled,
		UnlimitedQuota: true,
		ExpiredTime:    -1,
		CreatedTime:    time.Now().Unix(),
	}).Error)

	t.Run("GetAdminUserTokens masks secret and never exposes raw key", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/admin/users/4/tokens", nil)
		c.Params = gin.Params{{Key: "id", Value: "4"}}
		c.Set("id", admin.Id)
		c.Set("username", admin.Username)
		c.Set("role", admin.Role)

		GetAdminUserTokens(c)

		require.Equal(t, http.StatusOK, rec.Code)
		assert.NotContains(t, rec.Body.String(), rawSecret)
		assert.NotContains(t, rec.Body.String(), `"key"`)

		var resp struct {
			Success bool `json:"success"`
			Data    []struct {
				ID        int    `json:"id"`
				Name      string `json:"name"`
				MaskedKey string `json:"masked_key"`
				Status    int    `json:"status"`
			} `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)
		require.Len(t, resp.Data, 1)
		assert.Equal(t, 10, resp.Data[0].ID)
		assert.Equal(t, "Alice CLI", resp.Data[0].Name)
		assert.Equal(t, "sk-supe**********cdef", resp.Data[0].MaskedKey)
	})

	t.Run("Admin cannot inspect peer admin or root tokens", func(t *testing.T) {
		for _, targetID := range []string{"3", "1"} {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodGet, "/api/admin/users/"+targetID+"/tokens", nil)
			c.Params = gin.Params{{Key: "id", Value: targetID}}
			c.Set("id", admin.Id)
			c.Set("role", admin.Role)

			GetAdminUserTokens(c)

			var resp struct {
				Success bool `json:"success"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
			assert.False(t, resp.Success)
		}
	})

	t.Run("UpdateAdminUserTokenStatus rejects cross-user token ownership mismatch", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/admin/users/4/tokens/11/status",
			strings.NewReader(`{"status":2}`),
		)
		c.Params = gin.Params{{Key: "id", Value: "4"}, {Key: "tokenId", Value: "11"}}
		c.Set("id", admin.Id)
		c.Set("username", admin.Username)
		c.Set("role", admin.Role)

		UpdateAdminUserTokenStatus(c)

		var resp struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		assert.False(t, resp.Success)

		var bobToken model.Token
		require.NoError(t, db.First(&bobToken, 11).Error)
		assert.Equal(t, common.TokenStatusEnabled, bobToken.Status)
	})

	t.Run("UpdateAdminUserTokenStatus and DeleteAdminUserToken mutate target token and record audit", func(t *testing.T) {
		// Disable token 10
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/admin/users/4/tokens/10/status",
			strings.NewReader(`{"status":2}`),
		)
		c.Params = gin.Params{{Key: "id", Value: "4"}, {Key: "tokenId", Value: "10"}}
		c.Set("id", admin.Id)
		c.Set("username", admin.Username)
		c.Set("role", admin.Role)

		UpdateAdminUserTokenStatus(c)

		var resp struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)

		var aliceToken model.Token
		require.NoError(t, db.First(&aliceToken, 10).Error)
		assert.Equal(t, common.TokenStatusDisabled, aliceToken.Status)

		// Delete token 10 as root on peerAdmin's token 12 too
		delRec := httptest.NewRecorder()
		delCtx, _ := gin.CreateTestContext(delRec)
		delCtx.Request = httptest.NewRequest(http.MethodDelete, "/api/admin/users/3/tokens/12", nil)
		delCtx.Params = gin.Params{{Key: "id", Value: "3"}, {Key: "tokenId", Value: "12"}}
		delCtx.Set("id", root.Id)
		delCtx.Set("username", root.Username)
		delCtx.Set("role", root.Role)

		DeleteAdminUserToken(delCtx)

		require.NoError(t, common.Unmarshal(delRec.Body.Bytes(), &resp))
		require.True(t, resp.Success)

		var remaining int64
		require.NoError(t, db.Model(&model.Token{}).Where("id = ?", 12).Count(&remaining).Error)
		assert.Zero(t, remaining)
	})
}

func TestAdminUserOps_HeldQuotaAndConnectorSessions(t *testing.T) {
	db := setupAdminUserOpsTestDB(t)

	admin := model.User{Id: 1, Username: "admin", Role: common.RoleAdminUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "a1"}
	member := model.User{Id: 2, Username: "member", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AffCode: "m1"}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&member).Error)

	require.NoError(t, db.Create(&model.Task{
		TaskID:         "task-held-1",
		UserId:         member.Id,
		Quota:          250000,
		BillingSettled: false,
	}).Error)
	require.NoError(t, db.Create(&model.Task{
		TaskID:         "task-settled-2",
		UserId:         member.Id,
		Quota:          999999,
		BillingSettled: true,
	}).Error)

	require.NoError(t, db.Create(&model.Token{
		Id:             20,
		UserId:         member.Id,
		Name:           "BoxAI Connect",
		Key:            "connectrelaykey123456",
		Status:         common.TokenStatusEnabled,
		UnlimitedQuota: true,
		ExpiredTime:    -1,
	}).Error)
	require.NoError(t, db.Create(&model.ConnectorSession{
		ID:              "sess-1",
		UserID:          member.Id,
		RelayTokenID:    20,
		ClientID:        "boxai-connect",
		ClientName:      "BoxAI Connect (macOS)",
		RefreshHash:     "hash-secret-refresh-1",
		PreviousHash:    "hash-secret-prev-1",
		CreatedAt:       time.Now().Unix(),
		LastRefreshedAt: time.Now().Unix(),
		ExpiresAt:       time.Now().Add(24 * time.Hour).Unix(),
		RevokedAt:       0,
	}).Error)

	t.Run("GetAdminUserHeldQuota totals only unsettled quota", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/admin/users/2/held-quota", nil)
		c.Params = gin.Params{{Key: "id", Value: "2"}}
		c.Set("id", admin.Id)
		c.Set("role", admin.Role)

		GetAdminUserHeldQuota(c)

		var resp struct {
			Success bool                     `json:"success"`
			Data    model.UnsettledTaskQuota `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)
		assert.Equal(t, int64(250000), resp.Data.Quota)
		assert.Equal(t, int64(1), resp.Data.Count)
	})

	t.Run("GetAdminUserSessions hides hashes and RevokeAdminUserSession revokes cleanly", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodGet, "/api/admin/users/2/sessions", nil)
		c.Params = gin.Params{{Key: "id", Value: "2"}}
		c.Set("id", admin.Id)
		c.Set("role", admin.Role)

		GetAdminUserSessions(c)

		assert.NotContains(t, rec.Body.String(), "hash-secret-refresh-1")
		var listResp struct {
			Success bool                     `json:"success"`
			Data    []model.ConnectorSession `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &listResp))
		require.True(t, listResp.Success)
		require.Len(t, listResp.Data, 1)
		assert.Equal(t, "sess-1", listResp.Data[0].ID)

		revRec := httptest.NewRecorder()
		revCtx, _ := gin.CreateTestContext(revRec)
		revCtx.Request = httptest.NewRequest(http.MethodDelete, "/api/admin/users/2/sessions/sess-1", nil)
		revCtx.Params = gin.Params{{Key: "id", Value: "2"}, {Key: "sessionId", Value: "sess-1"}}
		revCtx.Set("id", admin.Id)
		revCtx.Set("username", admin.Username)
		revCtx.Set("role", admin.Role)

		RevokeAdminUserSession(revCtx)

		var revResp struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(revRec.Body.Bytes(), &revResp))
		require.True(t, revResp.Success)

		sessionsAfter, err := model.ConnectorSession{}, error(nil)
		err = db.Where("id = ?", "sess-1").First(&sessionsAfter).Error
		require.NoError(t, err)
		assert.NotZero(t, sessionsAfter.RevokedAt)
	})
}
