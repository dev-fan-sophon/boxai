package controller

import (
	"strings"

	"github.com/gin-gonic/gin"
)

func adminMCPDomain(op adminMCPOperation) string {
	path := strings.TrimPrefix(op.Path, "/api/")
	section, rest, _ := strings.Cut(path, "/")
	switch section {
	case "workspace-admin", "ebox":
		return "ebox"
	case "channel", "route_groups":
		return "channels"
	case "subscription", "redemption", "reward", "sepay", "topup":
		return "billing"
	case "option":
		switch strings.SplitN(rest, "/", 2)[0] {
		case "waffo-pancake", "exchange-rate", "payment_compliance", "bank-qr":
			return "billing"
		}
	case "user":
		if strings.HasPrefix(rest, "topup") {
			return "billing"
		}
		return "users"
	case "admin":
		switch strings.SplitN(rest, "/", 2)[0] {
		case "diagnostics":
			return "diagnostics"
		case "users", "segments", "email":
			return "users"
		case "pricing":
			return "billing"
		}
	case "group", "prefill_group":
		return "users"
	case "vendors", "models", "deployments":
		return "models"
	case "monitor", "data":
		return "monitor"
	case "diagnostics", "log", "task", "performance", "status":
		return "diagnostics"
	}
	return "system"
}

var adminMCPDomainKeywords = map[string]string{
	"ebox":        "workspace workspaces team organization 工作区 工作空间 团队 企业 không gian làm việc nhóm",
	"channels":    "channel upstream provider 渠道 通道 上游 供应商 kênh nhà cung cấp",
	"billing":     "payment 计费 账单 支付 thanh toán hóa đơn",
	"users":       "user account 用户 账号 账户 người dùng tài khoản",
	"models":      "model 模型 mô hình",
	"monitor":     "monitoring 监控 giám sát",
	"system":      "system 系统 hệ thống",
	"diagnostics": "diagnostic troubleshoot 排查 诊断 chẩn đoán",
}

// Match concepts against the route, not the whole domain: e.g. channel tests
// should not crowd out status changes in a search for 渠道 状态.
var adminMCPKeywords = map[string]string{
	"policy":        "plan budget expiry allowed models 策略 预算 到期 模型 白名单 chính sách ngân sách",
	"alerts":        "告警 警报 cảnh báo",
	"overview":      "概览 总览 tổng quan",
	"usage":         "用量 使用量 tiêu thụ sử dụng",
	"remove":        "delete 删除 移除 xóa",
	"failed":        "失败 扣费 lỗi thất bại",
	"compensation":  "refund 补偿 退款 hoàn tiền",
	"profitability": "margin 利润 利润率 lợi nhuận",
	"availability":  "可用性 khả dụng",
	"requests":      "请求 yêu cầu",
	"model":         "模型 mô hình",
	"channel":       "渠道 kênh",
	"member":        "role monthly limit 成员 角色 月限额 thành viên vai trò hạn mức",
	"detail":        "audit history usage 审计 详情 lịch sử chi tiết",
	"quota":         "balance credit topup top up 余额 额度 配额 充值 加款 số dư hạn mức nạp tiền",
	"manageuser":    "quota balance credit 额度 余额 số dư",
	"topup":         "top up recharge deposit order 充值 入金 订单 nạp tiền đơn hàng",
	"subscription":  "plan 订阅 套餐 đăng ký gói",
	"redemption":    "redeem code 兑换码 mã đổi",
	"coupon":        "优惠券 mã giảm giá",
	"reward":        "奖励 phần thưởng",
	"pricing":       "price cost 定价 价格 giá",
	"status":        "enable disable 状态 启用 禁用 停用 trạng thái bật tắt",
	"route":         "routing failover 路由 故障转移 định tuyến",
	"key":           "密钥 khóa",
	"health":        "健康 tình trạng",
	"log":           "logs audit usage 日志 审计 消费 nhật ký",
	"error":         "failure 错误 失败 lỗi",
	"email":         "mail 邮件 邮箱 thư",
	"option":        "settings config 设置 配置 cài đặt",
	"test":          "probe 测试 检测 kiểm tra",
	"list":          "search 查询 列表 搜索 danh sách tìm kiếm",
	"search":        "find 查询 搜索 tìm kiếm",
	"add":           "create 新增 添加 thêm tạo",
	"create":        "add 创建 新增 tạo thêm",
	"update":        "edit 修改 更新 编辑 cập nhật sửa",
	"delete":        "remove 删除 xóa",
}

type adminMCPSearchHit struct {
	adminMCPOperation
	Domain string `json:"domain"`
}

func adminMCPSearch(c *gin.Context, ops []adminMCPOperation, arguments map[string]any) map[string]any {
	domain := strings.ToLower(strings.TrimSpace(anyString(arguments["domain"])))
	if domain != "" && adminMCPDomainKeywords[domain] == "" {
		return adminMCPToolResult("unknown domain; use ebox, channels, billing, users, models, monitor, system or diagnostics", true)
	}
	offset := max(0, anyInt(arguments["offset"], 0))
	limit := min(100, max(1, anyInt(arguments["limit"], 30)))
	query := strings.ToLower(anyString(arguments["query"]))
	// Chinese queries frequently join the object and action without spaces.
	for _, word := range []string{"工作区", "工作空间", "团队", "渠道", "模型", "用户", "订阅", "成员", "充值", "余额", "额度", "状态", "日志", "监控", "路由", "密钥", "查询", "搜索", "添加", "修改", "删除"} {
		query = strings.ReplaceAll(query, word, " "+word+" ")
	}
	terms := strings.Fields(query)
	matches := []adminMCPSearchHit{}
	total := 0
operations:
	for _, op := range ops {
		d := adminMCPDomain(op)
		if domain != "" && d != domain || !adminMCPCanUse(c, op) {
			continue
		}
		if len(terms) != 0 {
			base := strings.ToLower(op.Name + " " + op.Method + " " + op.Path + " " + op.Risk + " " + adminMCPHandlerName(op.Handler))
			text := base + " " + d + " " + adminMCPDomainKeywords[d]
			for key, keywords := range adminMCPKeywords {
				if strings.Contains(base, key) {
					text += " " + keywords
				}
			}
			for _, term := range terms {
				if !strings.Contains(text, term) {
					continue operations
				}
			}
		}
		if total >= offset && len(matches) < limit {
			matches = append(matches, adminMCPSearchHit{op, d})
		}
		total++
	}
	result := map[string]any{"operations": matches, "total": total, "offset": offset, "limit": limit, "has_more": offset+len(matches) < total}
	if offset+len(matches) < total {
		result["next_offset"] = offset + len(matches)
	}
	return adminMCPToolResult(result, false)
}
