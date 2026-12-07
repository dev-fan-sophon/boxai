package service

import (
	"github.com/dev-fan-sophon/boxai/service/relayconvert"
)

func ShouldChatCompletionsUseResponsesGlobal(channelID int, channelType int, model string) bool {
	return relayconvert.ShouldChatCompletionsUseResponsesGlobal(channelID, channelType, model)
}
