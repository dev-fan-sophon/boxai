package service

import (
	"errors"
	"fmt"
	"sync"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/logger"
	"github.com/dev-fan-sophon/boxai/model"
	relaycommon "github.com/dev-fan-sophon/boxai/relay/common"
	"github.com/dev-fan-sophon/boxai/types"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

// ---------------------------------------------------------------------------
// BillingSession — 统一计费会话
// ---------------------------------------------------------------------------

// BillingSession 封装单次请求的预扣费/结算/退款生命周期。
// 实现 relaycommon.BillingSettler 接口。
type BillingSession struct {
	relayInfo        *relaycommon.RelayInfo
	funding          FundingSource
	preConsumedQuota int  // 实际预扣额度（信任用户可能为 0）
	tokenConsumed    int  // 令牌额度实际扣减量
	extraReserved    int  // 发送前补充预扣的额度（订阅退款时需要单独回滚）
	trusted          bool // 是否命中信任额度旁路
	fundingSettled   bool // funding.Settle 已成功，资金来源已提交
	settled          bool // Settle 全部完成（资金 + 令牌）
	refunded         bool // Refund 已调用
	mu               sync.Mutex
}

// Settle 根据实际消耗额度进行结算。
// 资金来源和令牌额度分两步提交：若资金来源已提交但令牌调整失败，
// 会标记 fundingSettled 防止 Refund 对已提交的资金来源执行退款。
func (s *BillingSession) Settle(actualQuota int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.settled {
		return nil
	}
	delta := actualQuota - s.preConsumedQuota
	if s.relayInfo.ForcePreConsume {
		if delta != 0 {
			operation, _, err := model.ApplyBillingOperation(s.operationInput(
				model.BillingOperationSettle,
				fmt.Sprintf("%s:settle:%d", s.operationKey(), actualQuota),
				delta,
				actualQuota,
			))
			if err != nil {
				return err
			}
			s.applyOperation(operation)
		}
		s.preConsumedQuota = actualQuota
		s.tokenConsumed = actualQuota
		s.settled = true
		s.syncRelayInfo()
		projectBillingOperationCaches(s.relayInfo.UserId, s.relayInfo.TokenId)
		return nil
	}
	if delta == 0 {
		s.settled = true
		return nil
	}
	// 1) 调整资金来源（仅在尚未提交时执行，防止重复调用）
	if !s.fundingSettled {
		if err := s.funding.Settle(delta); err != nil {
			return err
		}
		s.fundingSettled = true
	}
	// 2) 调整令牌额度
	var tokenErr error
	if !s.relayInfo.IsPlayground {
		if delta > 0 {
			tokenErr = model.DecreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, delta)
		} else {
			tokenErr = model.IncreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, -delta)
		}
		if tokenErr != nil {
			// 资金来源已提交，令牌调整失败只能记录日志；标记 settled 防止 Refund 误退资金
			common.SysLog(fmt.Sprintf("error adjusting token quota after funding settled (userId=%d, tokenId=%d, delta=%d): %s",
				s.relayInfo.UserId, s.relayInfo.TokenId, delta, tokenErr.Error()))
		}
	}
	// 3) 更新 relayInfo 上的订阅 PostDelta（用于日志），按实际生效的差额计
	if sub, ok := s.funding.(*SubscriptionFunding); ok {
		s.relayInfo.SubscriptionPostDelta += sub.settledDelta
	}
	s.settled = true
	return tokenErr
}

// Refund 退还所有预扣费，幂等安全，异步执行。
func (s *BillingSession) Refund(c *gin.Context) {
	s.mu.Lock()
	if s.settled || s.refunded || !s.needsRefundLocked() {
		s.mu.Unlock()
		return
	}
	s.refunded = true
	s.mu.Unlock()
	if s.relayInfo.ForcePreConsume {
		operation, _, err := model.ApplyBillingOperation(s.operationInput(
			model.BillingOperationRefund,
			s.operationKey()+":refund",
			-s.preConsumedQuota,
			0,
		))
		if err != nil {
			common.SysLog("error applying atomic billing refund: " + err.Error())
			return
		}
		s.applyOperation(operation)
		projectBillingOperationCaches(s.relayInfo.UserId, s.relayInfo.TokenId)
		return
	}

	logger.LogInfo(c, fmt.Sprintf("用户 %d 请求失败, 返还预扣费（token_quota=%s, funding=%s）",
		s.relayInfo.UserId,
		logger.FormatQuota(s.tokenConsumed),
		s.funding.Source(),
	))

	// 复制需要的值到闭包中
	tokenId := s.relayInfo.TokenId
	tokenKey := s.relayInfo.TokenKey
	isPlayground := s.relayInfo.IsPlayground
	tokenConsumed := s.tokenConsumed
	extraReserved := s.extraReserved
	subscriptionId := s.relayInfo.SubscriptionId
	usageGeneration := s.relayInfo.SubscriptionUsageGeneration
	funding := s.funding

	gopool.Go(func() {
		// 1) 退还资金来源
		if err := funding.Refund(); err != nil {
			common.SysLog("error refunding billing source: " + err.Error())
		}
		if extraReserved > 0 && funding.Source() == BillingSourceSubscription && subscriptionId > 0 {
			if err := model.PostConsumeUserSubscriptionDelta(subscriptionId, usageGeneration, -int64(extraReserved)); err != nil {
				common.SysLog("error refunding subscription extra reserved quota: " + err.Error())
			}
		}
		// 2) 退还令牌额度
		if tokenConsumed > 0 && !isPlayground {
			if err := model.IncreaseTokenQuota(tokenId, tokenKey, tokenConsumed); err != nil {
				common.SysLog("error refunding token quota: " + err.Error())
			}
		}
	})
}

// NeedsRefund 返回是否存在需要退还的预扣状态。
func (s *BillingSession) NeedsRefund() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.needsRefundLocked()
}

func (s *BillingSession) needsRefundLocked() bool {
	if s.settled || s.refunded || s.fundingSettled {
		// fundingSettled 时资金来源已提交结算，不能再退预扣费
		return false
	}
	if s.tokenConsumed > 0 {
		return true
	}
	// 订阅可能在 tokenConsumed=0 时仍预扣了额度
	if sub, ok := s.funding.(*SubscriptionFunding); ok && sub.preConsumed > 0 {
		return true
	}
	return false
}

// GetPreConsumedQuota 返回实际预扣的额度。
func (s *BillingSession) GetPreConsumedQuota() int {
	return s.preConsumedQuota
}

func (s *BillingSession) Reserve(targetQuota int) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.settled || s.refunded || targetQuota <= s.preConsumedQuota {
		return nil
	}

	delta := targetQuota - s.preConsumedQuota
	if delta <= 0 {
		return nil
	}
	if s.relayInfo.ForcePreConsume {
		operation, _, err := model.ApplyBillingOperation(s.operationInput(
			model.BillingOperationReserve,
			fmt.Sprintf("%s:reserve:%d", s.operationKey(), targetQuota),
			delta,
			targetQuota,
		))
		if err != nil {
			return billingReservationError(err)
		}
		s.applyOperation(operation)
		s.preConsumedQuota = targetQuota
		s.tokenConsumed = targetQuota
		s.extraReserved += delta
		s.syncRelayInfo()
		projectBillingOperationCaches(s.relayInfo.UserId, s.relayInfo.TokenId)
		return nil
	}

	if err := s.reserveFunding(delta); err != nil {
		return err
	}
	if err := s.reserveToken(delta); err != nil {
		s.rollbackFundingReserve(delta)
		return err
	}

	s.preConsumedQuota += delta
	s.tokenConsumed += delta
	s.extraReserved += delta
	s.trusted = false
	s.syncRelayInfo()
	return nil
}

// ---------------------------------------------------------------------------
// PreConsume — 统一预扣费入口（含信任额度旁路）
// ---------------------------------------------------------------------------

// preConsume 执行预扣费：信任检查 -> 令牌预扣 -> 资金来源预扣。
// 任一步骤失败时原子回滚已完成的步骤。
func (s *BillingSession) preConsume(c *gin.Context, quota int) *types.NewAPIError {
	effectiveQuota := quota
	if s.relayInfo.ForcePreConsume {
		operation, _, err := model.ApplyBillingOperation(s.operationInput(
			model.BillingOperationInitial,
			s.operationKey()+":initial",
			effectiveQuota,
			effectiveQuota,
		))
		if err != nil {
			return billingReservationError(err)
		}
		s.applyOperation(operation)
		s.preConsumedQuota = effectiveQuota
		s.tokenConsumed = effectiveQuota
		s.syncRelayInfo()
		projectBillingOperationCaches(s.relayInfo.UserId, s.relayInfo.TokenId)
		return nil
	}

	// ---- 信任额度旁路 ----
	if s.shouldTrust(c) {
		s.trusted = true
		effectiveQuota = 0
		logger.LogInfo(c, fmt.Sprintf("用户 %d 额度充足, 信任且不需要预扣费 (funding=%s)", s.relayInfo.UserId, s.funding.Source()))
	} else if effectiveQuota > 0 {
		logger.LogInfo(c, fmt.Sprintf("用户 %d 需要预扣费 %s (funding=%s)", s.relayInfo.UserId, logger.FormatQuota(effectiveQuota), s.funding.Source()))
	}

	// ---- 1) 预扣令牌额度 ----
	if effectiveQuota > 0 {
		if err := PreConsumeTokenQuota(s.relayInfo, effectiveQuota); err != nil {
			return billingReservationError(err)
		}
		s.tokenConsumed = effectiveQuota
	}

	// ---- 2) 预扣资金来源 ----
	if err := s.funding.PreConsume(effectiveQuota); err != nil {
		// 预扣费失败，回滚令牌额度
		if s.tokenConsumed > 0 && !s.relayInfo.IsPlayground {
			if rollbackErr := model.IncreaseTokenQuota(s.relayInfo.TokenId, s.relayInfo.TokenKey, s.tokenConsumed); rollbackErr != nil {
				common.SysLog(fmt.Sprintf("error rolling back token quota (userId=%d, tokenId=%d, amount=%d, fundingErr=%s): %s",
					s.relayInfo.UserId, s.relayInfo.TokenId, s.tokenConsumed, err.Error(), rollbackErr.Error()))
			}
			s.tokenConsumed = 0
		}
		return billingReservationError(err)
	}

	s.preConsumedQuota = effectiveQuota

	// ---- 同步 RelayInfo 兼容字段 ----
	s.syncRelayInfo()

	return nil
}

func (s *BillingSession) operationKey() string {
	if s.relayInfo.BillingOperationKey == "" {
		s.relayInfo.BillingOperationKey = s.relayInfo.RequestId
	}
	return "async:" + s.relayInfo.BillingOperationKey
}

func (s *BillingSession) operationInput(kind, key string, delta, charged int) model.BillingOperationInput {
	// The overage period comes from the wallet funding itself: the initial
	// operation runs before syncRelayInfo copies it onto RelayInfo.
	overageSubscriptionID, overageUsageGeneration := 0, int64(0)
	if wallet, ok := s.funding.(*WalletFunding); ok {
		overageSubscriptionID, overageUsageGeneration = wallet.overageSubscriptionId, wallet.overageUsageGeneration
	}
	return model.BillingOperationInput{IdempotencyKey: key, Kind: kind, UserID: s.relayInfo.UserId,
		TokenID: s.relayInfo.TokenId, SubscriptionID: s.relayInfo.SubscriptionId,
		SubscriptionUsageGeneration: s.relayInfo.SubscriptionUsageGeneration,
		OverageSubscriptionID:       overageSubscriptionID,
		OverageUsageGeneration:      overageUsageGeneration,
		BillingSource:               s.funding.Source(), Delta: delta, ChargedQuota: charged, ReferenceKey: s.operationKey() + ":initial",
		SetChargeToTarget: kind != model.BillingOperationInitial, ModelName: s.relayInfo.OriginModelName}
}

func (s *BillingSession) applyOperation(operation *model.BillingOperation) {
	if operation == nil {
		return
	}
	if operation.SubscriptionID > 0 {
		s.relayInfo.SubscriptionId = operation.SubscriptionID
		s.relayInfo.SubscriptionUsageGeneration = operation.SubscriptionUsageGeneration
		if funding, ok := s.funding.(*SubscriptionFunding); ok {
			funding.subscriptionId = operation.SubscriptionID
			funding.usageGeneration = operation.SubscriptionUsageGeneration
			funding.preConsumed = int64(operation.ChargedQuota)
		}
	}
}

func projectBillingOperationCaches(userID, tokenID int) {
	for _, operation := range model.PendingBillingOperationProjections(100) {
		if operation.UserID != userID || operation.TokenID != tokenID {
			continue
		}
		if model.InvalidateUserCache(operation.UserID) != nil {
			continue
		}
		if operation.TokenID > 0 && model.InvalidateUserTokensCache(operation.UserID) != nil {
			continue
		}
		_ = model.CompleteBillingOperationProjection(operation.ID)
	}
}
func (s *BillingSession) reserveFunding(delta int) error {
	switch funding := s.funding.(type) {
	case *WalletFunding:
		// Keep the same arrears semantics as settlement: reserve the full
		// retry delta even if it makes the wallet balance negative. This keeps
		// the recorded reservation reconciled with the actual balance change.
		if err := model.DecreaseUserQuota(funding.userId, delta); err != nil {
			return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
		}
		funding.consumed += delta
		funding.trackOverage(delta)
		return nil
	case *SubscriptionFunding:
		if err := model.PostConsumeUserSubscriptionDelta(funding.subscriptionId, funding.usageGeneration, int64(delta)); err != nil {
			return billingReservationError(err)
		}
		return nil
	case *WorkspaceFunding:
		// Like the wallet, a retry's reservation may overdraw the team.
		if err := model.AdjustWorkspaceQuota(funding.workspaceId, funding.userId, funding.modelName, delta); err != nil {
			return types.NewError(err, types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
		}
		funding.consumed += delta
		return nil
	default:
		return types.NewError(fmt.Errorf("unsupported funding source: %s", s.funding.Source()), types.ErrorCodeUpdateDataError, types.ErrOptionWithSkipRetry())
	}
}

func (s *BillingSession) rollbackFundingReserve(delta int) {
	switch funding := s.funding.(type) {
	case *WalletFunding:
		if err := model.IncreaseUserQuota(funding.userId, delta); err != nil {
			common.SysLog("error rolling back wallet funding reserve: " + err.Error())
		} else {
			funding.consumed -= delta
			funding.trackOverage(-delta)
		}
	case *SubscriptionFunding:
		if err := model.PostConsumeUserSubscriptionDelta(funding.subscriptionId, funding.usageGeneration, -int64(delta)); err != nil {
			common.SysLog("error rolling back subscription funding reserve: " + err.Error())
		}
	case *WorkspaceFunding:
		if err := model.AdjustWorkspaceQuota(funding.workspaceId, funding.userId, funding.modelName, -delta); err != nil {
			common.SysLog("error rolling back workspace funding reserve: " + err.Error())
		} else {
			funding.consumed -= delta
		}
	}
}

func (s *BillingSession) reserveToken(delta int) error {
	if delta <= 0 || s.relayInfo.IsPlayground {
		return nil
	}
	if err := PreConsumeTokenQuota(s.relayInfo, delta); err != nil {
		return billingReservationError(err)
	}
	return nil
}

// shouldTrust 统一信任额度检查，适用于钱包和订阅。
func (s *BillingSession) shouldTrust(c *gin.Context) bool {
	// 异步任务（ForcePreConsume=true）必须预扣全额，不允许信任旁路
	if s.relayInfo.ForcePreConsume {
		return false
	}

	trustQuota := common.GetTrustQuota()
	if trustQuota <= 0 {
		return false
	}

	// Redis metadata can outlive a failed cache invalidation. A stale cached
	// unlimited flag or balance must never enable the no-reservation fast path.
	token, err := model.GetTokenByKey(s.relayInfo.TokenKey, true)
	if err != nil || (!token.UnlimitedQuota && token.RemainQuota <= trustQuota) {
		return false
	}

	switch s.funding.Source() {
	case BillingSourceWallet:
		userQuota, err := model.GetUserQuota(s.relayInfo.UserId)
		return err == nil && userQuota > trustQuota
	case BillingSourceSubscription:
		// 订阅不能启用信任旁路。原因：
		// 1. PreConsumeUserSubscription 要求 amount>0 来创建预扣记录并锁定订阅
		// 2. SubscriptionFunding.PreConsume 忽略参数，始终用 s.amount 预扣
		// 3. 若信任旁路将 effectiveQuota 设为 0，会导致 preConsumedQuota 与实际订阅预扣不一致
		return false
	default:
		return false
	}
}

// syncRelayInfo 将 BillingSession 的状态同步到 RelayInfo 的兼容字段上。
func (s *BillingSession) syncRelayInfo() {
	info := s.relayInfo
	info.FinalPreConsumedQuota = s.preConsumedQuota
	info.BillingSource = s.funding.Source()

	if sub, ok := s.funding.(*SubscriptionFunding); ok {
		info.SubscriptionId = sub.subscriptionId
		info.SubscriptionUsageGeneration = sub.usageGeneration
		info.SubscriptionPreConsumed = sub.preConsumed + int64(s.extraReserved)
		info.SubscriptionPostDelta = 0
		info.SubscriptionAmountTotal = sub.AmountTotal
		info.SubscriptionAmountUsedAfterPreConsume = sub.AmountUsedAfter + int64(s.extraReserved)
		info.SubscriptionPlanId = sub.PlanId
		info.SubscriptionPlanTitle = sub.PlanTitle
	} else {
		info.SubscriptionId = 0
		info.SubscriptionUsageGeneration = 0
		info.SubscriptionPreConsumed = 0
	}
	if wallet, ok := s.funding.(*WalletFunding); ok {
		info.OverageSubscriptionId = wallet.overageSubscriptionId
		info.OverageSubscriptionUsageGeneration = wallet.overageUsageGeneration
	} else {
		info.OverageSubscriptionId = 0
		info.OverageSubscriptionUsageGeneration = 0
	}
}

// ---------------------------------------------------------------------------
// NewBillingSession 工厂 — 根据计费偏好创建会话并处理回退
// ---------------------------------------------------------------------------

// NewBillingSession 创建计费会话。资金链固定为：
// 有订阅 → 订阅额度 → 额外用量（钱包余额，需用户开启且在每周期上限内）→ 拒绝；
// 无订阅 → 钱包余额（pay-as-you-go）。
func NewBillingSession(c *gin.Context, relayInfo *relaycommon.RelayInfo, preConsumedQuota int) (*BillingSession, *types.NewAPIError) {
	if relayInfo == nil {
		return nil, types.NewError(fmt.Errorf("relayInfo is nil"), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}

	// 钱包路径需要先检查用户额度。overageSubscriptionId > 0 时本次消费计入该订阅周期的额外用量。
	tryWallet := func(overageSubscriptionId int, overageUsageGeneration int64) (*BillingSession, *types.NewAPIError) {
		userQuota, err := model.GetUserQuota(relayInfo.UserId)
		if err != nil {
			return nil, billingDataError(err, types.ErrorCodeQueryDataError)
		}
		if userQuota <= 0 {
			return nil, types.NewFundingError(ErrInsufficientWalletQuota, types.ErrorCodeInsufficientUserQuota)
		}
		if userQuota-preConsumedQuota < 0 {
			// A synchronous request is billed by what it uses, and the estimate
			// charges a cached context and max_tokens in full, so it can far
			// exceed the real cost. Reserving the remaining balance lets the
			// request run and refuses the next one until the user tops up.
			// Async tasks must reserve their full price, and a saturated
			// estimate (a request that could never be paid) is still refused.
			if relayInfo.ForcePreConsume || relayInfo.QuotaClamp != nil || preConsumedQuota >= common.MaxQuota {
				return nil, types.NewFundingError(ErrInsufficientWalletQuota, types.ErrorCodeInsufficientUserQuota)
			}
			preConsumedQuota = userQuota
		}
		relayInfo.UserQuota = userQuota

		session := &BillingSession{
			relayInfo: relayInfo,
			funding: &WalletFunding{userId: relayInfo.UserId, overageSubscriptionId: overageSubscriptionId,
				overageUsageGeneration: overageUsageGeneration},
		}
		if apiErr := session.preConsume(c, preConsumedQuota); apiErr != nil {
			return nil, apiErr
		}
		return session, nil
	}

	trySubscription := func() (*BillingSession, *types.NewAPIError) {
		subConsume := int64(preConsumedQuota)
		if subConsume <= 0 {
			subConsume = 1
		}
		session := &BillingSession{
			relayInfo: relayInfo,
			funding: &SubscriptionFunding{
				requestId: relayInfo.RequestId,
				userId:    relayInfo.UserId,
				modelName: relayInfo.OriginModelName,
				amount:    subConsume,
			},
		}
		// 必须传 subConsume 而非 preConsumedQuota，保证 SubscriptionFunding.amount、
		// preConsume 参数和 FinalPreConsumedQuota 三者一致，避免订阅多扣费。
		if apiErr := session.preConsume(c, int(subConsume)); apiErr != nil {
			return nil, apiErr
		}
		return session, nil
	}

	if workspaceId, err := workspaceFundingFor(c, relayInfo); err != nil {
		return nil, billingDataError(err, types.ErrorCodeQueryDataError)
	} else if workspaceId > 0 {
		return tryWorkspace(c, relayInfo, workspaceId, preConsumedQuota)
	}

	hasSub, subCheckErr := model.HasActiveUserSubscription(relayInfo.UserId)
	if subCheckErr != nil {
		return nil, billingDataError(subCheckErr, types.ErrorCodeQueryDataError)
	}
	if !hasSub {
		return tryWallet(0, 0)
	}

	session, apiErr := trySubscription()
	if apiErr == nil {
		return session, nil
	}
	if apiErr.GetErrorCode() != types.ErrorCodeInsufficientSubscriptionQuota {
		return nil, apiErr
	}

	// 订阅额度不足 → 额外用量回退。套餐必须允许（AllowWalletOverflow），
	// 用户必须显式开启，且不超过用户设定的每周期上限。
	allowOverflow, overflowErr := model.UserActiveSubscriptionsAllowWalletOverflow(relayInfo.UserId)
	if overflowErr != nil {
		return nil, billingDataError(overflowErr, types.ErrorCodeQueryDataError)
	}
	if !allowOverflow {
		return nil, apiErr
	}
	if !relayInfo.UserSetting.OverageEnabled {
		return nil, types.NewFundingError(apiErr, types.ErrorCodeSubscriptionOverageDisabled)
	}
	primarySub, primaryErr := model.GetPrimaryActiveSubscriptionForOverage(relayInfo.UserId)
	if primaryErr != nil {
		return nil, billingDataError(primaryErr, types.ErrorCodeQueryDataError)
	}
	overageSubscriptionId := 0
	var overageUsageGeneration int64
	if primarySub != nil {
		overageSubscriptionId = primarySub.Id
		overageUsageGeneration = primarySub.UsageGeneration
		if limitUsd := relayInfo.UserSetting.OverageLimitUsd; limitUsd > 0 {
			// 上限是软限额（并发请求可能轻微超出），只做阈值比较，不参与计费换算。
			limitQuota := decimal.NewFromFloat(limitUsd).
				Mul(decimal.NewFromFloat(common.QuotaPerUnit)).
				IntPart()
			if primarySub.OverageUsed+int64(preConsumedQuota) > limitQuota {
				return nil, types.NewFundingError(apiErr, types.ErrorCodeSubscriptionOverageLimitExceeded)
			}
		}
	}
	session, apiErr = tryWallet(overageSubscriptionId, overageUsageGeneration)
	return session, apiErr
}

// Only typed, locally verified quota failures are actionable funding errors.
func billingReservationError(err error) *types.NewAPIError {
	switch {
	case errors.Is(err, ErrInsufficientWalletQuota), errors.Is(err, model.ErrWalletQuotaInsufficient):
		return types.NewFundingError(err, types.ErrorCodeInsufficientUserQuota)
	case errors.Is(err, model.ErrSubscriptionQuotaInsufficient):
		return types.NewFundingError(err, types.ErrorCodeInsufficientSubscriptionQuota)
	case errors.Is(err, model.ErrWorkspaceQuotaInsufficient):
		return types.NewFundingError(err, types.ErrorCodeInsufficientTeamQuota)
	case errors.Is(err, model.ErrWorkspaceMemberLimit):
		return types.NewFundingError(err, types.ErrorCodeTeamMemberLimitExceeded)
	case errors.Is(err, model.ErrWorkspaceDisabled), errors.Is(err, model.ErrWorkspaceBillingMember):
		return types.NewFundingError(err, types.ErrorCodeTeamFundingUnavailable)
	case errors.Is(err, model.ErrTokenQuotaInsufficient):
		return types.NewFundingError(err, types.ErrorCodePreConsumeTokenQuotaFailed)
	default:
		return billingDataError(err, types.ErrorCodeUpdateDataError)
	}
}

func billingDataError(err error, code types.ErrorCode) *types.NewAPIError {
	fault := types.NewError(err, code, types.ErrOptionWithSkipRetry())
	fault.SetPublicFault(code, "BoxAI could not process billing. Please try again later.", 500)
	return fault
}

// workspaceFundingFor returns the team that pays for this request, or 0 for
// the user's own wallet or subscription. A team pays for what its members do
// in Ebox, which the gateway learns from Ebox's authenticated internal call,
// and for everything its service accounts do. Personal tokens on the main
// site stay on the member's own wallet.
func workspaceFundingFor(c *gin.Context, relayInfo *relaycommon.RelayInfo) (int, error) {
	if serviceWorkspace := relayInfo.UserSetting.ServiceWorkspaceId; serviceWorkspace > 0 {
		return serviceWorkspace, nil
	}
	if c == nil || !c.GetBool(string(constant.ContextKeyWorkspaceFunding)) {
		return 0, nil
	}
	workspace, _, err := model.GetUserWorkspace(relayInfo.UserId)
	if err != nil || workspace == nil {
		return 0, err
	}
	return workspace.Id, nil
}

// tryWorkspace reserves the request's estimate from the team. Membership,
// the team's status, and the member's monthly limit are checked under the
// team's row lock inside the reservation.
func tryWorkspace(c *gin.Context, relayInfo *relaycommon.RelayInfo, workspaceId int, preConsumedQuota int) (*BillingSession, *types.NewAPIError) {
	available, err := model.WorkspaceAvailableQuota(workspaceId, relayInfo.UserId)
	if err != nil {
		return nil, billingReservationError(err)
	}
	// Like the wallet, a synchronous request runs on what is left and the
	// next one is refused. Async tasks and saturated estimates must reserve
	// in full, so their reservation below refuses them with the reason.
	partial := !relayInfo.ForcePreConsume && relayInfo.QuotaClamp == nil && preConsumedQuota < common.MaxQuota
	if available < int64(preConsumedQuota) && partial {
		preConsumedQuota = int(available)
	}
	funding := &WorkspaceFunding{workspaceId: workspaceId, userId: relayInfo.UserId, modelName: relayInfo.OriginModelName}
	session := &BillingSession{relayInfo: relayInfo, funding: funding}
	if apiErr := session.preConsume(c, preConsumedQuota); apiErr != nil {
		return nil, apiErr
	}
	return session, nil
}
