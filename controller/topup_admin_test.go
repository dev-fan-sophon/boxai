package controller

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupTopUpAdminTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&model.User{},
		&model.TopUp{},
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

func TestAdminCompleteTopUp_LocalizedErrorsAndAuditTrail(t *testing.T) {
	db := setupTopUpAdminTestDB(t)

	admin := model.User{
		Id:       1,
		Username: "root",
		Role:     common.RoleRootUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		AffCode:  "root-topup",
	}
	member := model.User{
		Id:       2,
		Username: "alice",
		Role:     common.RoleCommonUser,
		Status:   common.UserStatusEnabled,
		Group:    "default",
		AffCode:  "alice-topup",
		Quota:    1000,
	}
	require.NoError(t, db.Create(&admin).Error)
	require.NoError(t, db.Create(&member).Error)

	require.NoError(t, db.Create(&model.TopUp{
		Id:              10,
		UserId:          member.Id,
		Amount:          5,
		Money:           5,
		TradeNo:         "BANKQR-ORD-10",
		PaymentMethod:   model.PaymentMethodBankQR,
		PaymentProvider: model.PaymentProviderBankQR,
		CreateTime:      common.GetTimestamp(),
		Status:          common.TopUpStatusPending,
	}).Error)

	require.NoError(t, db.Create(&model.TopUp{
		Id:              11,
		UserId:          member.Id,
		Amount:          10,
		Money:           10,
		FaceCurrency:    "USD",
		TradeNo:         "STRIPE-ORD-11",
		PaymentMethod:   model.PaymentMethodStripe,
		PaymentProvider: model.PaymentProviderStripe,
		CreateTime:      common.GetTimestamp(),
		Status:          common.TopUpStatusPending,
	}).Error)

	t.Run("rejects empty trade_no with localized invalid params error", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/user/topup/complete",
			strings.NewReader(`{"trade_no":""}`),
		)
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("Accept-Language", "en")
		c.Set("id", admin.Id)
		c.Set("username", admin.Username)
		c.Set("role", admin.Role)

		AdminCompleteTopUp(c)

		require.Equal(t, http.StatusOK, rec.Code)
		var resp struct {
			Success bool   `json:"success"`
			Message string `json:"message"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		assert.False(t, resp.Success)
		assert.NotEmpty(t, resp.Message)
		assert.NotContains(t, resp.Message, "参数错误")
	})

	t.Run("rejects bank_qr order and keeps status pending", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/user/topup/complete",
			strings.NewReader(`{"trade_no":"BANKQR-ORD-10"}`),
		)
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", admin.Id)
		c.Set("username", admin.Username)
		c.Set("role", admin.Role)

		AdminCompleteTopUp(c)

		var resp struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		assert.False(t, resp.Success)

		var order model.TopUp
		require.NoError(t, db.First(&order, 10).Error)
		assert.Equal(t, common.TopUpStatusPending, order.Status)
	})

	t.Run("completes pending non-bank-qr order credits quota and records audit log", func(t *testing.T) {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/user/topup/complete",
			strings.NewReader(`{"trade_no":"STRIPE-ORD-11"}`),
		)
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("id", admin.Id)
		c.Set("username", admin.Username)
		c.Set("role", admin.Role)

		AdminCompleteTopUp(c)

		require.Equal(t, http.StatusOK, rec.Code)
		var resp struct {
			Success bool `json:"success"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)

		var order model.TopUp
		require.NoError(t, db.First(&order, 11).Error)
		assert.Equal(t, common.TopUpStatusSuccess, order.Status)

		var updatedMember model.User
		require.NoError(t, db.First(&updatedMember, member.Id).Error)
		assert.Equal(t, 1000+int(10*common.QuotaPerUnit), updatedMember.Quota)

		var auditLogs []model.Log
		require.NoError(t, db.Where("type = ?", model.LogTypeManage).Find(&auditLogs).Error)
		require.Len(t, auditLogs, 1)
		assert.Contains(t, auditLogs[0].Other, "topup.manual_complete")
		assert.Contains(t, auditLogs[0].Content, "STRIPE-ORD-11")
	})
}
