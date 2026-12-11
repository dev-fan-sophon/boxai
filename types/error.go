package types

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/dev-fan-sophon/boxai/common"
)

type OpenAIError struct {
	Message  string          `json:"message"`
	Type     string          `json:"type"`
	Param    string          `json:"param"`
	Code     any             `json:"code"`
	Metadata json.RawMessage `json:"metadata,omitempty"`
}

type ClaudeError struct {
	Type    string `json:"type,omitempty"`
	Message string `json:"message,omitempty"`
}

type ErrorType string

const (
	ErrorTypeNewAPIError   ErrorType = "new_api_error"
	ErrorTypeOpenAIError   ErrorType = "openai_error"
	ErrorTypeClaudeError   ErrorType = "claude_error"
	ErrorTypeGeminiError   ErrorType = "gemini_error"
	ErrorTypeRerankError   ErrorType = "rerank_error"
	ErrorTypeUpstreamError ErrorType = "upstream_error"
)

type ErrorCode string

const (
	ErrorCodeInvalidRequest         ErrorCode = "invalid_request"
	ErrorCodeSensitiveWordsDetected ErrorCode = "sensitive_words_detected"
	ErrorCodeViolationFeeGrokCSAM   ErrorCode = "violation_fee.grok.csam"

	// new api error
	ErrorCodeCountTokenFailed  ErrorCode = "count_token_failed"
	ErrorCodeModelPriceError   ErrorCode = "model_price_error"
	ErrorCodeInvalidApiType    ErrorCode = "invalid_api_type"
	ErrorCodeJsonMarshalFailed ErrorCode = "json_marshal_failed"
	ErrorCodeDoRequestFailed   ErrorCode = "do_request_failed"
	// ErrorCodeFirstTokenTimeout reports a stream whose upstream sent no byte
	// within the first-token deadline.
	ErrorCodeFirstTokenTimeout  ErrorCode = "first_token_timeout"
	ErrorCodeGetChannelFailed   ErrorCode = "get_channel_failed"
	ErrorCodeGenRelayInfoFailed ErrorCode = "gen_relay_info_failed"

	// channel error
	ErrorCodeChannelNoAvailableKey        ErrorCode = "channel:no_available_key"
	ErrorCodeChannelParamOverrideInvalid  ErrorCode = "channel:param_override_invalid"
	ErrorCodeChannelHeaderOverrideInvalid ErrorCode = "channel:header_override_invalid"
	ErrorCodeChannelModelMappedError      ErrorCode = "channel:model_mapped_error"
	ErrorCodeChannelAwsClientError        ErrorCode = "channel:aws_client_error"
	ErrorCodeChannelInvalidKey            ErrorCode = "channel:invalid_key"
	ErrorCodeChannelResponseTimeExceeded  ErrorCode = "channel:response_time_exceeded"

	// client request error
	ErrorCodeRequestCancelled      ErrorCode = "request_cancelled"
	ErrorCodeRequestTimeout        ErrorCode = "request_timeout"
	ErrorCodeReadRequestBodyFailed ErrorCode = "read_request_body_failed"
	ErrorCodeConvertRequestFailed  ErrorCode = "convert_request_failed"
	ErrorCodeAccessDenied          ErrorCode = "access_denied"

	// request error
	ErrorCodeBadRequestBody ErrorCode = "bad_request_body"

	// response error
	ErrorCodeReadResponseBodyFailed ErrorCode = "read_response_body_failed"
	ErrorCodeBadResponseStatusCode  ErrorCode = "bad_response_status_code"
	ErrorCodeBadResponse            ErrorCode = "bad_response"
	ErrorCodeBadResponseBody        ErrorCode = "bad_response_body"
	ErrorCodeEmptyResponse          ErrorCode = "empty_response"
	ErrorCodeAwsInvokeError         ErrorCode = "aws_invoke_error"
	ErrorCodeModelNotFound          ErrorCode = "model_not_found"
	ErrorCodePromptBlocked          ErrorCode = "prompt_blocked"

	// sql error
	ErrorCodeQueryDataError  ErrorCode = "query_data_error"
	ErrorCodeUpdateDataError ErrorCode = "update_data_error"

	// quota error
	ErrorCodeInsufficientUserQuota            ErrorCode = "insufficient_user_quota"
	ErrorCodePreConsumeTokenQuotaFailed       ErrorCode = "pre_consume_token_quota_failed"
	ErrorCodeInsufficientSubscriptionQuota    ErrorCode = "insufficient_subscription_quota"
	ErrorCodeSubscriptionOverageDisabled      ErrorCode = "subscription_overage_disabled"
	ErrorCodeSubscriptionOverageLimitExceeded ErrorCode = "subscription_overage_limit_exceeded"
	// Ebox team funding.
	ErrorCodeInsufficientTeamQuota   ErrorCode = "insufficient_team_quota"
	ErrorCodeTeamMemberLimitExceeded ErrorCode = "team_member_limit_exceeded"
	ErrorCodeTeamFundingUnavailable  ErrorCode = "team_funding_unavailable"
)

// NewFundingError is for locally verified funding failures, never upstream errors.
func NewFundingError(err error, code ErrorCode) *NewAPIError {
	message := ""
	switch code {
	case ErrorCodeInsufficientUserQuota:
		message = "Insufficient wallet balance. Open BoxAI Web at https://you-box.com, go to Wallet, and top up to continue."
	case ErrorCodeInsufficientSubscriptionQuota:
		message = "Insufficient subscription quota. Review your plan in BoxAI Web billing settings or wait for your quota to reset."
	case ErrorCodeSubscriptionOverageDisabled:
		message = "Subscription quota is exhausted and extra usage is disabled. Enable extra usage in BoxAI Web Wallet settings or wait for your quota to reset."
	case ErrorCodeSubscriptionOverageLimitExceeded:
		message = "Your extra usage limit has been reached. Adjust the limit in BoxAI Web Wallet settings or wait for your quota to reset."
	case ErrorCodeInsufficientTeamQuota:
		message = "Your team's balance is used up. Ask your team admin to contact BoxAI to top it up."
	case ErrorCodeTeamMemberLimitExceeded:
		message = "You have reached your monthly limit in this team. Ask your team admin to raise it, or wait until next month."
	case ErrorCodeTeamFundingUnavailable:
		message = "Your team cannot pay for this request because it is disabled or you are no longer a member. Contact your team admin."
	case ErrorCodePreConsumeTokenQuotaFailed:
		message = "Insufficient API token quota. Increase this token's quota in BoxAI Web API token settings or use another token."
	default:
		panic("unsupported funding error code")
	}
	fault := NewErrorWithStatusCode(err, code, http.StatusForbidden, ErrOptionWithSkipRetry())
	fault.SetPublicFault(code, message, http.StatusForbidden)
	return fault
}

type NewAPIError struct {
	Err            error
	RelayError     any
	publicMessage  string
	publicCode     ErrorCode
	diagnostic     map[string]any
	originalStatus int
	skipRetry      bool
	recordErrorLog *bool
	errorType      ErrorType
	errorCode      ErrorCode
	StatusCode     int
	Metadata       json.RawMessage
}

// Unwrap enables errors.Is / errors.As to work with NewAPIError by exposing the underlying error.
func (e *NewAPIError) Unwrap() error {
	if e == nil {
		return nil
	}
	return e.Err
}

func (e *NewAPIError) GetErrorCode() ErrorCode {
	if e == nil {
		return ""
	}
	return e.errorCode
}

func (e *NewAPIError) GetErrorType() ErrorType {
	if e == nil {
		return ""
	}
	return e.errorType
}

func (e *NewAPIError) Error() string {
	if e == nil {
		return ""
	}
	if e.Err == nil {
		// fallback message when underlying error is missing
		return string(e.errorCode)
	}
	return e.Err.Error()
}

// SetPublicFault keeps provider diagnostics internal while exposing a stable
// BoxAI service error to API clients and user-visible logs.
func (e *NewAPIError) SetPublicFault(code ErrorCode, message string, statusCode int) {
	if e == nil {
		return
	}
	if e.originalStatus == 0 {
		e.originalStatus = e.StatusCode
	}
	e.publicCode = code
	e.publicMessage = message
	if statusCode != 0 {
		e.StatusCode = statusCode
	}
}

// OriginalStatusCode is the status before public sanitization. Routing and
// channel health must not treat a sanitized credential error as an HTTP 502.
func (e *NewAPIError) OriginalStatusCode() int {
	if e.originalStatus != 0 {
		return e.originalStatus
	}
	return e.StatusCode
}

func (e *NewAPIError) PublicMessage(upstreamURLs ...string) string {
	if e != nil && e.publicMessage != "" {
		return e.publicMessage
	}
	return e.MaskSensitiveError(upstreamURLs...)
}

func (e *NewAPIError) PublicCode() ErrorCode {
	if e != nil && e.publicCode != "" {
		return e.publicCode
	}
	return e.GetErrorCode()
}

func (e *NewAPIError) SetDiagnostic(details map[string]any) {
	if e != nil {
		e.diagnostic = details
	}
}

func (e *NewAPIError) Diagnostic() map[string]any {
	return e.diagnostic
}

func (e *NewAPIError) ErrorWithStatusCode() string {
	if e == nil {
		return ""
	}
	msg := e.Error()
	if e.StatusCode == 0 {
		return msg
	}
	if msg == "" {
		return fmt.Sprintf("status_code=%d", e.StatusCode)
	}
	return fmt.Sprintf("status_code=%d, %s", e.StatusCode, msg)
}

// MaskSensitiveError masks the upstream addresses of the channel that produced
// the error in the error text; see common.MaskSensitiveInfo.
func (e *NewAPIError) MaskSensitiveError(upstreamURLs ...string) string {
	if e == nil {
		return ""
	}
	if e.Err == nil {
		return string(e.errorCode)
	}
	errStr := e.Err.Error()
	if e.errorCode == ErrorCodeCountTokenFailed {
		return errStr
	}
	return common.MaskSensitiveInfo(errStr, upstreamURLs...)
}

func (e *NewAPIError) MaskSensitiveErrorWithStatusCode(upstreamURLs ...string) string {
	if e == nil {
		return ""
	}
	if e.publicMessage != "" {
		return fmt.Sprintf("status_code=%d, %s", e.StatusCode, e.publicMessage)
	}
	msg := e.MaskSensitiveError(upstreamURLs...)
	if e.StatusCode == 0 {
		return msg
	}
	if msg == "" {
		return fmt.Sprintf("status_code=%d", e.StatusCode)
	}
	return fmt.Sprintf("status_code=%d, %s", e.StatusCode, msg)
}

func (e *NewAPIError) SetMessage(message string) {
	e.Err = errors.New(message)
}

// ToOpenAIError masks the upstream addresses in the message; pass those of the
// channel that produced the error, or none when no channel did.
func (e *NewAPIError) ToOpenAIError(upstreamURLs ...string) OpenAIError {
	var result OpenAIError
	switch e.errorType {
	case ErrorTypeOpenAIError:
		if openAIError, ok := e.RelayError.(OpenAIError); ok {
			result = openAIError
		}
	case ErrorTypeClaudeError:
		if claudeError, ok := e.RelayError.(ClaudeError); ok {
			result = OpenAIError{
				Message: e.Error(),
				Type:    claudeError.Type,
				Param:   "",
				Code:    e.errorCode,
			}
		}
	default:
		result = OpenAIError{
			Message: e.Error(),
			Type:    string(e.errorType),
			Param:   "",
			Code:    e.errorCode,
		}
	}
	if e.publicMessage != "" {
		result.Message = e.publicMessage
		result.Type = "boxai_error"
		result.Code = e.publicCode
		result.Param = ""
		result.Metadata = nil
	} else if e.errorCode != ErrorCodeCountTokenFailed {
		result.Message = common.MaskSensitiveInfo(result.Message, upstreamURLs...)
	}
	if result.Message == "" {
		result.Message = string(e.errorType)
	}
	return result
}

// ToClaudeError masks the upstream addresses like ToOpenAIError.
func (e *NewAPIError) ToClaudeError(upstreamURLs ...string) ClaudeError {
	var result ClaudeError
	switch e.errorType {
	case ErrorTypeOpenAIError:
		if openAIError, ok := e.RelayError.(OpenAIError); ok {
			result = ClaudeError{
				Message: e.Error(),
				Type:    fmt.Sprintf("%v", openAIError.Code),
			}
		}
	case ErrorTypeClaudeError:
		if claudeError, ok := e.RelayError.(ClaudeError); ok {
			result = claudeError
		}
	default:
		result = ClaudeError{
			Message: e.Error(),
			Type:    string(e.errorType),
		}
	}
	if e.publicMessage != "" {
		result.Message = e.publicMessage
		result.Type = string(e.publicCode)
	} else if e.errorCode != ErrorCodeCountTokenFailed {
		result.Message = common.MaskSensitiveInfo(result.Message, upstreamURLs...)
	}
	if result.Message == "" {
		result.Message = string(e.errorType)
	}
	return result
}

type NewAPIErrorOptions func(*NewAPIError)

func NewError(err error, errorCode ErrorCode, ops ...NewAPIErrorOptions) *NewAPIError {
	var newErr *NewAPIError
	// 保留深层传递的 new err
	if errors.As(err, &newErr) {
		for _, op := range ops {
			op(newErr)
		}
		return newErr
	}
	e := &NewAPIError{
		Err:        err,
		RelayError: nil,
		errorType:  ErrorTypeNewAPIError,
		StatusCode: http.StatusInternalServerError,
		errorCode:  errorCode,
	}
	for _, op := range ops {
		op(e)
	}
	return e
}

func NewOpenAIError(err error, errorCode ErrorCode, statusCode int, ops ...NewAPIErrorOptions) *NewAPIError {
	var newErr *NewAPIError
	// 保留深层传递的 new err
	if errors.As(err, &newErr) {
		if newErr.RelayError == nil {
			openaiError := OpenAIError{
				Message: newErr.Error(),
				Type:    string(errorCode),
				Code:    errorCode,
			}
			newErr.RelayError = openaiError
		}
		for _, op := range ops {
			op(newErr)
		}
		return newErr
	}
	openaiError := OpenAIError{
		Message: err.Error(),
		Type:    string(errorCode),
		Code:    errorCode,
	}
	return WithOpenAIError(openaiError, statusCode, ops...)
}

func InitOpenAIError(errorCode ErrorCode, statusCode int, ops ...NewAPIErrorOptions) *NewAPIError {
	openaiError := OpenAIError{
		Type: string(errorCode),
		Code: errorCode,
	}
	return WithOpenAIError(openaiError, statusCode, ops...)
}

func NewErrorWithStatusCode(err error, errorCode ErrorCode, statusCode int, ops ...NewAPIErrorOptions) *NewAPIError {
	e := &NewAPIError{
		Err: err,
		RelayError: OpenAIError{
			Message: err.Error(),
			Type:    string(errorCode),
		},
		errorType:  ErrorTypeNewAPIError,
		StatusCode: statusCode,
		errorCode:  errorCode,
	}
	for _, op := range ops {
		op(e)
	}

	return e
}

func WithOpenAIError(openAIError OpenAIError, statusCode int, ops ...NewAPIErrorOptions) *NewAPIError {
	code, ok := openAIError.Code.(string)
	if !ok {
		if openAIError.Code != nil {
			code = fmt.Sprintf("%v", openAIError.Code)
		} else {
			code = "unknown_error"
		}
	}
	if openAIError.Type == "" {
		openAIError.Type = "upstream_error"
	}
	e := &NewAPIError{
		RelayError: openAIError,
		errorType:  ErrorTypeOpenAIError,
		StatusCode: statusCode,
		Err:        errors.New(openAIError.Message),
		errorCode:  ErrorCode(code),
	}
	// OpenRouter
	if len(openAIError.Metadata) > 0 {
		openAIError.Message = fmt.Sprintf("%s (%s)", openAIError.Message, openAIError.Metadata)
		e.Metadata = openAIError.Metadata
		e.RelayError = openAIError
		e.Err = errors.New(openAIError.Message)
	}
	for _, op := range ops {
		op(e)
	}
	return e
}

func WithClaudeError(claudeError ClaudeError, statusCode int, ops ...NewAPIErrorOptions) *NewAPIError {
	if claudeError.Type == "" {
		claudeError.Type = "upstream_error"
	}
	e := &NewAPIError{
		RelayError: claudeError,
		errorType:  ErrorTypeClaudeError,
		StatusCode: statusCode,
		Err:        errors.New(claudeError.Message),
		errorCode:  ErrorCode(claudeError.Type),
	}
	for _, op := range ops {
		op(e)
	}
	return e
}

func IsChannelError(err *NewAPIError) bool {
	if err == nil {
		return false
	}
	return strings.HasPrefix(string(err.errorCode), "channel:")
}

func IsSkipRetryError(err *NewAPIError) bool {
	if err == nil {
		return false
	}

	return err.skipRetry
}

func ErrOptionWithSkipRetry() NewAPIErrorOptions {
	return func(e *NewAPIError) {
		e.skipRetry = true
	}
}

func ErrOptionWithNoRecordErrorLog() NewAPIErrorOptions {
	return func(e *NewAPIError) {
		e.recordErrorLog = common.GetPointer(false)
	}
}

func ErrOptionWithStatusCode(statusCode int) NewAPIErrorOptions {
	return func(e *NewAPIError) {
		e.StatusCode = statusCode
	}
}

func ErrOptionWithHideErrMsg(replaceStr string) NewAPIErrorOptions {
	return func(e *NewAPIError) {
		if common.DebugEnabled {
			fmt.Printf("ErrOptionWithHideErrMsg: %s, origin error: %s", replaceStr, e.Err)
		}
		e.Err = errors.New(replaceStr)
	}
}

func IsRecordErrorLog(e *NewAPIError) bool {
	if e == nil {
		return false
	}
	if e.recordErrorLog == nil {
		// default to true if not set
		return true
	}
	return *e.recordErrorLog
}
