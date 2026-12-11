package controller

import (
	"errors"
	"strconv"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type modelPricingRequest struct {
	model.ModelPrice
	OfficialPricing string `json:"official_pricing"`
}

// UpdateModelPricing sets what a model sells for, in USD.
func UpdateModelPricing(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiErrorMsg(c, "invalid model id")
		return
	}
	var request modelPricingRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiErrorMsg(c, "invalid request body")
		return
	}
	if err := model.UpdateModelPrice(id, request.ModelPrice, request.OfficialPricing); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "model not found")
			return
		}
		common.ApiErrorMsg(c, err.Error())
		return
	}
	var updated model.Model
	if err := model.DB.First(&updated, id).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.RefreshPricing()
	recordManageAudit(c, "pricing.update", map[string]interface{}{"model_name": updated.ModelName, "billing_mode": updated.BillingMode})
	common.ApiSuccess(c, &updated)
}

// GetModelOfficialPricing returns the official price the model is compared with.
func GetModelOfficialPricing(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiErrorMsg(c, "invalid model id")
		return
	}
	var m model.Model
	if err := model.DB.First(&m, id).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	reference, source := model.ResolveOfficialPricing(&m)
	common.ApiSuccess(c, gin.H{"reference": reference, "source": source})
}
