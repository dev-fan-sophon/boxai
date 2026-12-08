package model

import (
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/logger"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
)

const (
	TopUpAmountUnitUSDCent = "usd_cent"
	TopUpAmountUnitQuota   = "quota"
)

type TopUp struct {
	SePaySnapshot         `gorm:"embedded"`
	TopUpDiscountSnapshot `gorm:"embedded"`
	Id                    int     `json:"id"`
	UserId                int     `json:"user_id" gorm:"index"`
	Amount                int64   `json:"amount"`
	AmountUnit            string  `json:"amount_unit" gorm:"type:varchar(16)"`
	Money                 float64 `json:"money"`
	FaceAmountMinor       int64   `json:"face_amount_minor"`
	FaceCurrency          string  `json:"face_currency" gorm:"type:varchar(8)"`
	CreditFXRate          string  `json:"credit_fx_rate" gorm:"type:varchar(32)"`
	CreditFXSource        string  `json:"credit_fx_source" gorm:"type:varchar(128)"`
	CreditFXQuotedAt      int64   `json:"credit_fx_quoted_at"`
	TradeNo               string  `json:"trade_no" gorm:"unique;type:varchar(255);index"`
	PaymentMethod         string  `json:"payment_method" gorm:"type:varchar(50)"`
	PaymentProvider       string  `json:"payment_provider" gorm:"type:varchar(50);default:''"`
	CreateTime            int64   `json:"create_time"`
	CompleteTime          int64   `json:"complete_time"`
	Status                string  `json:"status"`
}

const (
	PaymentMethodStripe       = "stripe"
	PaymentMethodCreem        = "creem"
	PaymentMethodWaffo        = "waffo"
	PaymentMethodWaffoPancake = "waffo_pancake"
	PaymentMethodBalance      = "balance"
	PaymentMethodBankQR       = "bank_qr"
)

const (
	PaymentProviderEpay         = "epay"
	PaymentProviderStripe       = "stripe"
	PaymentProviderCreem        = "creem"
	PaymentProviderWaffo        = "waffo"
	PaymentProviderWaffoPancake = "waffo_pancake"
	PaymentProviderBalance      = "balance"
	PaymentProviderBankQR       = "bank_qr"
)

var (
	ErrPaymentMethodMismatch     = errors.New("payment method mismatch")
	ErrTopUpNotFound             = errors.New("topup not found")
	ErrTopUpStatusInvalid        = errors.New("topup status invalid")
	ErrBankQRProofReviewRequired = errors.New("Bank QR orders require payment-proof review")
	ErrInvalidTopUpQuota         = errors.New("invalid top-up quota")
)

func BankQRQuota(amount int64) (int, error) {
	return TopUpQuota(&TopUp{Amount: amount})
}

func USDCents(cents int64) decimal.Decimal {
	return decimal.NewFromInt(cents).Shift(-2)
}

func USDToCents(amount decimal.Decimal) (int64, error) {
	if !amount.IsPositive() {
		return 0, errors.New("invalid top-up amount")
	}
	cents := amount.Shift(2)
	if !cents.Equal(cents.Truncate(0)) {
		return 0, errors.New("top-up amount must have at most two decimal places")
	}
	if cents.GreaterThan(decimal.NewFromInt(math.MaxInt64)) {
		return 0, errors.New("top-up amount is too large")
	}
	return cents.IntPart(), nil
}

func TopUpQuota(topUp *TopUp) (int, error) {
	if topUp == nil {
		return 0, errors.New("invalid top-up")
	}
	quotaPerUnit := common.QuotaPerUnit
	if quotaPerUnit <= 0 || math.IsNaN(quotaPerUnit) || math.IsInf(quotaPerUnit, 0) {
		return 0, errors.New("invalid quota unit")
	}

	var quotaDecimal decimal.Decimal
	switch topUp.AmountUnit {
	case TopUpAmountUnitUSDCent:
		if topUp.Amount <= 0 {
			return 0, errors.New("invalid top-up amount")
		}
		quotaDecimal = USDCents(topUp.Amount).Mul(decimal.NewFromFloat(quotaPerUnit))
	case TopUpAmountUnitQuota:
		quotaDecimal = decimal.NewFromInt(topUp.Amount)
	case "":
		// Orders created before amount units were recorded. A Creem order's
		// Amount is the product's configured quota, never money. Any other
		// legacy amount is money and is credited only when the order recorded
		// USD; VND or an unknown currency is never read as dollars.
		switch {
		case topUp.PaymentProvider == PaymentProviderCreem:
			quotaDecimal = decimal.NewFromInt(topUp.Amount)
		case !strings.EqualFold(topUp.FaceCurrency, "USD"):
			return 0, errors.New("top-up order has no recorded USD amount")
		case topUp.PaymentProvider == PaymentProviderStripe:
			quotaDecimal = decimal.NewFromFloat(topUp.Money).Mul(decimal.NewFromFloat(quotaPerUnit))
		default:
			if topUp.Amount <= 0 {
				return 0, errors.New("invalid top-up amount")
			}
			quotaDecimal = decimal.NewFromInt(topUp.Amount).Mul(decimal.NewFromFloat(quotaPerUnit))
		}
	default:
		return 0, errors.New("unknown top-up amount unit")
	}

	quota, err := common.WalletQuotaFromDecimalStrict(quotaDecimal)
	if err != nil || quota <= 0 {
		if err != nil {
			return 0, err
		}
		return 0, errors.New("invalid top-up quota")
	}
	return quota, nil
}

func (topUp *TopUp) Insert() error {
	var err error
	err = DB.Create(topUp).Error
	return err
}

func (topUp *TopUp) Update() error {
	var err error
	err = DB.Save(topUp).Error
	return err
}

func GetTopUpByTradeNo(tradeNo string) *TopUp {
	var topUp *TopUp
	var err error
	err = DB.Where("trade_no = ?", tradeNo).First(&topUp).Error
	if err != nil {
		return nil
	}
	return topUp
}

func UpdatePendingTopUpStatus(tradeNo string, expectedPaymentProvider string, targetStatus string) error {
	if tradeNo == "" {
		return errors.New("未提供支付单号")
	}

	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}

	return DB.Transaction(func(tx *gorm.DB) error {
		topUp := &TopUp{}
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(topUp).Error; err != nil {
			return ErrTopUpNotFound
		}
		if expectedPaymentProvider != "" && topUp.PaymentProvider != expectedPaymentProvider {
			return ErrPaymentMethodMismatch
		}
		if topUp.Status != common.TopUpStatusPending {
			return ErrTopUpStatusInvalid
		}

		topUp.Status = targetStatus
		return tx.Save(topUp).Error
	})
}

func topUpMaxCurrentQuota(creditedQuota int) (int, error) {
	if creditedQuota <= 0 || creditedQuota >= common.MaxWalletQuota {
		return 0, ErrInvalidTopUpQuota
	}
	// MaxWalletQuota is the highest wallet balance clients can represent
	// exactly, so a credit may not push the balance past it.
	return common.MaxWalletQuota - creditedQuota, nil
}

// ValidateTopUpQuotaCapacity performs the user-facing pre-payment check. The
// settlement path repeats the same invariant with an atomic conditional
// update, because the wallet balance can change after checkout creation.
func ValidateTopUpQuotaCapacity(userId int, creditedQuota int) error {
	maxCurrentQuota, err := topUpMaxCurrentQuota(creditedQuota)
	if err != nil {
		return err
	}
	var user User
	if err := DB.Select("quota").Where("id = ?", userId).First(&user).Error; err != nil {
		return err
	}
	if user.Quota > maxCurrentQuota {
		return ErrTopUpCreditExceedsMaximum
	}
	return nil
}

// creditTopUpQuota atomically enforces the wallet ceiling while adding
// quota. Keeping the predicate and increment in one UPDATE prevents concurrent
// callbacks or spends from racing a separate read/check, on every database.
func creditTopUpQuota(tx *gorm.DB, userId int, creditedQuota int, updates map[string]interface{}) error {
	maxCurrentQuota, err := topUpMaxCurrentQuota(creditedQuota)
	if err != nil {
		return err
	}

	updateFields := make(map[string]interface{}, len(updates)+1)
	for key, value := range updates {
		updateFields[key] = value
	}
	updateFields["quota"] = gorm.Expr("quota + ?", creditedQuota)

	result := tx.Model(&User{}).
		Where("id = ? AND quota <= ?", userId, maxCurrentQuota).
		Updates(updateFields)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 1 {
		return nil
	}

	var count int64
	if err := tx.Model(&User{}).Where("id = ?", userId).Count(&count).Error; err != nil {
		return err
	}
	if count == 0 {
		return gorm.ErrRecordNotFound
	}
	return ErrTopUpCreditExceedsMaximum
}

// creditTopUpOrderTx is the one credit-wallet step for every paid top-up
// order. It converts the order with TopUpQuota (WalletQuotaFromDecimalStrict),
// bounds it with ValidateWalletQuota, marks the locked pending order successful
// and credits the wallet under the MaxWalletQuota ceiling in the caller's
// transaction, so an order credits at most once.
func creditTopUpOrderTx(tx *gorm.DB, order *TopUp, userUpdates map[string]interface{}) (int, error) {
	if order.Status != common.TopUpStatusPending {
		return 0, ErrTopUpStatusInvalid
	}
	quota, err := TopUpQuota(order)
	if err == nil {
		err = common.ValidateWalletQuota(quota)
	}
	if err != nil {
		return 0, errors.Join(ErrInvalidTopUpQuota, err)
	}
	order.Status = common.TopUpStatusSuccess
	order.CompleteTime = common.GetTimestamp()
	if err := tx.Save(order).Error; err != nil {
		return 0, err
	}
	return quota, creditTopUpQuota(tx, order.UserId, quota, userUpdates)
}

// completeTopUpOrder locks a provider's order by trade number and credits it
// through creditTopUpOrderTx. A completed order is reported as alreadyDone.
// An empty provider accepts any provider; prepare may adjust the order and
// return extra user columns to write with the credit.
func completeTopUpOrder(tradeNo string, provider string, prepare func(tx *gorm.DB, order *TopUp) (map[string]interface{}, error)) (order *TopUp, quota int, alreadyDone bool, err error) {
	if tradeNo == "" {
		return nil, 0, false, errors.New("未提供支付单号")
	}
	refCol := "`trade_no`"
	if common.UsingMainDatabase(common.DatabaseTypePostgreSQL) {
		refCol = `"trade_no"`
	}
	order = &TopUp{}
	err = DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Where(refCol+" = ?", tradeNo).First(order).Error; err != nil {
			return ErrTopUpNotFound
		}
		if provider != "" && order.PaymentProvider != provider {
			return ErrPaymentMethodMismatch
		}
		if order.Status == common.TopUpStatusSuccess {
			alreadyDone = true
			return nil
		}
		var userUpdates map[string]interface{}
		if prepare != nil {
			var prepareErr error
			if userUpdates, prepareErr = prepare(tx, order); prepareErr != nil {
				return prepareErr
			}
		}
		var creditErr error
		quota, creditErr = creditTopUpOrderTx(tx, order, userUpdates)
		return creditErr
	})
	if err != nil {
		return order, 0, false, err
	}
	if !alreadyDone {
		if cacheErr := invalidateUserCache(order.UserId); cacheErr != nil {
			common.SysLog("failed to invalidate user cache after topup: " + cacheErr.Error())
		}
	}
	return order, quota, alreadyDone, nil
}

// RechargeEpay atomically completes an Epay order and credits its user. The
// order and user rows are locked in one transaction so concurrent callbacks,
// including callbacks handled by different app instances, can credit at most
// once. alreadyDone reports an idempotent callback for a completed order.
func RechargeEpay(tradeNo string, actualPaymentMethod string, callerIp string) (alreadyDone bool, err error) {
	topUp, quotaToAdd, alreadyDone, err := completeTopUpOrder(tradeNo, PaymentProviderEpay, func(_ *gorm.DB, order *TopUp) (map[string]interface{}, error) {
		if actualPaymentMethod != "" {
			order.PaymentMethod = actualPaymentMethod
		}
		return nil, nil
	})
	if err != nil {
		if !errors.Is(err, ErrTopUpNotFound) && !errors.Is(err, ErrPaymentMethodMismatch) && !errors.Is(err, ErrTopUpStatusInvalid) {
			common.SysError("epay topup failed: " + err.Error())
		}
		return false, err
	}
	if alreadyDone {
		return true, nil
	}

	common.SysLog(fmt.Sprintf("易支付充值成功 trade_no=%s user_id=%d quota_to_add=%d money=%.2f", topUp.TradeNo, topUp.UserId, quotaToAdd, topUp.Money))
	RecordTopupLog(topUp.UserId, fmt.Sprintf("使用在线充值成功，充值金额: %v，支付金额：%f", logger.LogQuota(quotaToAdd), topUp.Money), callerIp, topUp.PaymentMethod, PaymentProviderEpay)
	return false, nil
}

func Recharge(referenceId string, customerId string, callerIp string) (err error) {
	topUp, quota, alreadyDone, err := completeTopUpOrder(referenceId, PaymentProviderStripe, func(_ *gorm.DB, _ *TopUp) (map[string]interface{}, error) {
		return map[string]interface{}{"stripe_customer": customerId}, nil
	})
	if err != nil {
		common.SysError("topup failed: " + err.Error())
		return errors.New("充值失败，请稍后重试")
	}
	if alreadyDone {
		return nil
	}
	RecordTopupLog(topUp.UserId, fmt.Sprintf("使用在线充值成功，充值金额: %v，支付金额：%d", logger.FormatQuota(quota), topUp.Amount), callerIp, topUp.PaymentMethod, PaymentMethodStripe)
	return nil
}

// topUpQueryWindowSeconds 限制充值记录查询的时间窗口（秒）。
const topUpQueryWindowSeconds int64 = 30 * 24 * 60 * 60

// topUpQueryCutoff 返回允许查询的最早 create_time（秒级 Unix 时间戳）。
func topUpQueryCutoff() int64 {
	return common.GetTimestamp() - topUpQueryWindowSeconds
}

func GetUserTopUps(userId int, pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	// Start transaction
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	cutoff := topUpQueryCutoff()

	// Get total count within transaction
	err = tx.Model(&TopUp{}).Where("user_id = ? AND create_time >= ?", userId, cutoff).Count(&total).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Get paginated topups within same transaction
	err = tx.Where("user_id = ? AND create_time >= ?", userId, cutoff).Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error
	if err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	// Commit transaction
	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return topups, total, nil
}

// GetAllTopUps 获取全平台的充值记录（管理员使用，不限制时间窗口）
func GetAllTopUps(pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	if err = tx.Model(&TopUp{}).Count(&total).Error; err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	if err = tx.Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error; err != nil {
		tx.Rollback()
		return nil, 0, err
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}

	return topups, total, nil
}

// searchTopUpCountHardLimit 搜索充值记录时 COUNT 的安全上限，
// 防止对超大表执行无界 COUNT 触发 DoS。
const searchTopUpCountHardLimit = 10000

// SearchUserTopUps 按订单号搜索某用户的充值记录
func SearchUserTopUps(userId int, keyword string, pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	query := tx.Model(&TopUp{}).Where("user_id = ? AND create_time >= ?", userId, topUpQueryCutoff())
	if keyword != "" {
		pattern, perr := sanitizeLikePattern(keyword)
		if perr != nil {
			tx.Rollback()
			return nil, 0, perr
		}
		query = query.Where("trade_no LIKE ? ESCAPE '!'", pattern)
	}

	if err = query.Limit(searchTopUpCountHardLimit).Count(&total).Error; err != nil {
		tx.Rollback()
		common.SysError("failed to count search topups: " + err.Error())
		return nil, 0, errors.New("搜索充值记录失败")
	}

	if err = query.Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error; err != nil {
		tx.Rollback()
		common.SysError("failed to search topups: " + err.Error())
		return nil, 0, errors.New("搜索充值记录失败")
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}
	return topups, total, nil
}

// SearchAllTopUps 按订单号搜索全平台充值记录（管理员使用，不限制时间窗口）
func SearchAllTopUps(keyword string, pageInfo *common.PageInfo) (topups []*TopUp, total int64, err error) {
	tx := DB.Begin()
	if tx.Error != nil {
		return nil, 0, tx.Error
	}
	defer func() {
		if r := recover(); r != nil {
			tx.Rollback()
		}
	}()

	query := tx.Model(&TopUp{})
	if keyword != "" {
		pattern, perr := sanitizeLikePattern(keyword)
		if perr != nil {
			tx.Rollback()
			return nil, 0, perr
		}
		query = query.Where("trade_no LIKE ? ESCAPE '!'", pattern)
	}

	if err = query.Limit(searchTopUpCountHardLimit).Count(&total).Error; err != nil {
		tx.Rollback()
		common.SysError("failed to count search topups: " + err.Error())
		return nil, 0, errors.New("搜索充值记录失败")
	}

	if err = query.Order("id desc").Limit(pageInfo.GetPageSize()).Offset(pageInfo.GetStartIdx()).Find(&topups).Error; err != nil {
		tx.Rollback()
		common.SysError("failed to search topups: " + err.Error())
		return nil, 0, errors.New("搜索充值记录失败")
	}

	if err = tx.Commit().Error; err != nil {
		return nil, 0, err
	}
	return topups, total, nil
}

// ManualCompleteTopUp 管理员手动完成订单并给用户充值
func ManualCompleteTopUp(tradeNo string, callerIp string) error {
	topUp, quotaToAdd, alreadyDone, err := completeTopUpOrder(tradeNo, "", func(_ *gorm.DB, order *TopUp) (map[string]interface{}, error) {
		if order.PaymentProvider == PaymentProviderBankQR || order.PaymentProvider == PaymentProviderSePay {
			return nil, ErrBankQRProofReviewRequired
		}
		return nil, nil
	})
	if err != nil || alreadyDone {
		return err
	}
	RecordTopupLog(topUp.UserId, fmt.Sprintf("管理员补单成功，充值金额: %v，支付金额：%f", logger.FormatQuota(quotaToAdd), topUp.Money), callerIp, topUp.PaymentMethod, "admin")
	return nil
}

func RechargeCreem(referenceId string, customerEmail string, customerName string, callerIp string) (err error) {
	topUp, quota, alreadyDone, err := completeTopUpOrder(referenceId, PaymentProviderCreem, func(tx *gorm.DB, order *TopUp) (map[string]interface{}, error) {
		var user User
		if err := tx.Select("id", "email").First(&user, order.UserId).Error; err != nil {
			return nil, err
		}
		// 如果有客户邮箱，尝试更新用户邮箱（仅当用户邮箱为空时）
		if customerEmail != "" && user.Email == "" {
			return map[string]interface{}{"email": customerEmail}, nil
		}
		return nil, nil
	})
	if err != nil {
		common.SysError("creem topup failed: " + err.Error())
		return errors.New("充值失败，请稍后重试")
	}
	if alreadyDone {
		return nil
	}
	RecordTopupLog(topUp.UserId, fmt.Sprintf("使用Creem充值成功，充值额度: %v，支付金额：%.2f %s", quota, topUp.Money, topUp.FaceCurrency), callerIp, topUp.PaymentMethod, PaymentMethodCreem)
	return nil
}

func RechargeWaffo(tradeNo string, callerIp string) (err error) {
	topUp, quotaToAdd, alreadyDone, err := completeTopUpOrder(tradeNo, PaymentProviderWaffo, nil)
	if err != nil {
		common.SysError("waffo topup failed: " + err.Error())
		return errors.New("充值失败，请稍后重试")
	}
	if !alreadyDone {
		RecordTopupLog(topUp.UserId, fmt.Sprintf("Waffo充值成功，充值额度: %v，支付金额: %.2f", logger.FormatQuota(quotaToAdd), topUp.Money), callerIp, topUp.PaymentMethod, PaymentMethodWaffo)
	}
	return nil
}

func RechargeWaffoPancake(tradeNo string) (err error) {
	topUp, quotaToAdd, alreadyDone, err := completeTopUpOrder(tradeNo, PaymentProviderWaffoPancake, nil)
	if err != nil {
		common.SysError("waffo pancake topup failed: " + err.Error())
		return errors.New("充值失败，请稍后重试")
	}
	if !alreadyDone {
		RecordLog(topUp.UserId, LogTypeTopup, fmt.Sprintf("Waffo Pancake充值成功，充值额度: %v，支付金额: %.2f", logger.FormatQuota(quotaToAdd), topUp.Money))
	}
	return nil
}
