package model

// PlaygroundUserMemory is one durable cross-conversation fact about a user,
// extracted by the platform-paid memory model or curated by the user. Injected
// into the playground system prompt when the user enables long memory.
type PlaygroundUserMemory struct {
	Id     int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId int    `json:"user_id" gorm:"not null;index"`
	// Content is one self-contained fact, capped in the service layer.
	Content string `json:"content" gorm:"type:text"`
	// Category: profile | preference | project | other
	Category string `json:"category" gorm:"type:varchar(32)"`
	// SourceConversationId points at the thread the fact was extracted from
	// (0 when user-created).
	SourceConversationId int   `json:"source_conversation_id"`
	CreatedAt            int64 `json:"created_at" gorm:"bigint;index"`
	UpdatedAt            int64 `json:"updated_at" gorm:"bigint"`
}

func (PlaygroundUserMemory) TableName() string { return "playground_user_memories" }
