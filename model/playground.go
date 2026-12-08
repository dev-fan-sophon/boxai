package model

import (
	"errors"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"gorm.io/gorm"
)

var ErrPlaygroundAttachmentReferenced = errors.New("attachment is referenced by chat history")

// PlaygroundAsset stores user-owned media for the playground workbench.
type PlaygroundAsset struct {
	Id     int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId int    `json:"user_id" gorm:"not null;index"`
	Kind   string `json:"kind" gorm:"type:varchar(20);not null;index"` // image | video | audio | document
	// Source separates the user-curated asset library from files attached to a
	// chat turn, so composer attachments do not pollute the library picker.
	// Empty means library (legacy rows).
	Source     string `json:"source" gorm:"type:varchar(20);index"` // library | attachment
	Name       string `json:"name" gorm:"type:varchar(255)"`
	StorageKey string `json:"storage_key" gorm:"type:varchar(512);not null"`
	Backend    string `json:"backend" gorm:"type:varchar(16)"`    // local | r2 (empty = local, legacy)
	Visibility string `json:"visibility" gorm:"type:varchar(16)"` // private (default) | public
	PublicKey  string `json:"public_key" gorm:"type:varchar(512)"`
	PublicURL  string `json:"public_url" gorm:"type:varchar(1024)"`
	URL        string `json:"url" gorm:"type:varchar(1024)"` // public or app-relative URL
	Mime       string `json:"mime" gorm:"type:varchar(128)"`
	Size       int64  `json:"size"`
	// Empty is ready for legacy and server-side uploads. Direct PUTs remain
	// pending until a verified snapshot is stored under a server-only key.
	UploadState     string `json:"upload_state" gorm:"type:varchar(16);index"`
	UploadExpiresAt int64  `json:"upload_expires_at,omitempty" gorm:"bigint;index"`
	// ContentHash (sha256 hex) links document assets to their cached parse, so
	// the same file uploaded twice is only ever parsed once. Empty on legacy
	// rows and on non-document kinds.
	ContentHash string  `json:"-" gorm:"type:varchar(64);index"`
	Width       int     `json:"width"`
	Height      int     `json:"height"`
	Duration    float64 `json:"duration"`
	Category    string  `json:"category" gorm:"type:varchar(32);index"`
	Tags        string  `json:"tags" gorm:"type:varchar(512)"`
	Favorite    bool    `json:"favorite" gorm:"index"`
	CreatedAt   int64   `json:"created_at" gorm:"bigint;index"`
}

func (PlaygroundAsset) TableName() string { return "playground_assets" }

const (
	PlaygroundAssetSourceLibrary    = "library"
	PlaygroundAssetSourceAttachment = "attachment"
)

// PlaygroundDocumentParse caches the model-agnostic text extracted from a
// document asset, keyed by content hash. Chat requests only ever carry this
// text, never the document bytes, so any model can consume any document.
type PlaygroundDocumentParse struct {
	Id          int    `json:"id" gorm:"primaryKey;autoIncrement"`
	ContentHash string `json:"-" gorm:"type:varchar(64);not null;uniqueIndex"`
	// Status: processing | needs_ocr | done | failed
	Status string `json:"status" gorm:"type:varchar(20);not null;index"`
	// Parser: text-layer | office | vlm-ocr
	Parser string `json:"parser,omitempty" gorm:"type:varchar(20)"`
	// Text is capped in the service layer to stay inside MySQL's 64KB TEXT.
	Text         string `json:"-" gorm:"type:text"`
	ErrorMessage string `json:"error,omitempty" gorm:"type:text"`
	PageCount    int    `json:"page_count,omitempty"`
	// OCR contract: pages are rendered server-side, transcribed by the client
	// through the normal /pg relay (billed to the requesting user), and
	// imported back with the execution token.
	OcrPageCount   int    `json:"ocr_page_count,omitempty"`
	OcrModel       string `json:"ocr_model,omitempty" gorm:"type:varchar(191)"`
	ExecutionToken string `json:"-" gorm:"type:varchar(64)"`
	PagesBackend   string `json:"-" gorm:"type:varchar(16)"`
	PagesPrefix    string `json:"-" gorm:"type:varchar(512)"`
	CreatedAt      int64  `json:"created_at" gorm:"bigint;index"`
	UpdatedAt      int64  `json:"updated_at" gorm:"bigint"`
}

func (PlaygroundDocumentParse) TableName() string { return "playground_document_parses" }

const (
	PlaygroundParseStatusProcessing = "processing"
	PlaygroundParseStatusNeedsOCR   = "needs_ocr"
	PlaygroundParseStatusDone       = "done"
	PlaygroundParseStatusFailed     = "failed"
)

func CreatePlaygroundDocumentParse(parse *PlaygroundDocumentParse) error {
	now := time.Now().Unix()
	parse.CreatedAt = now
	parse.UpdatedAt = now
	return DB.Create(parse).Error
}

func GetPlaygroundDocumentParseByHash(contentHash string) (*PlaygroundDocumentParse, error) {
	var parse PlaygroundDocumentParse
	err := DB.Where("content_hash = ?", contentHash).First(&parse).Error
	return &parse, err
}

func UpdatePlaygroundDocumentParseCAS(id int, from string, updates map[string]any) error {
	updates["updated_at"] = time.Now().Unix()
	res := DB.Model(&PlaygroundDocumentParse{}).Where("id = ? AND status = ?", id, from).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// PlaygroundConversation is a cloud-synced chat or duo session.
// Kind: "chat" (default) | "duo". Empty kind is treated as chat for legacy rows.
type PlaygroundConversation struct {
	Id     int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId int    `json:"user_id" gorm:"not null;index"`
	Title  string `json:"title" gorm:"type:varchar(255)"`
	// Engine selected for the *next* turn (not per-turn history).
	Model string `json:"model" gorm:"type:varchar(191)"`
	Group string `json:"group" gorm:"type:varchar(50)"`
	// Kind distinguishes plain chat threads from multi-model (duo) sessions.
	Kind string `json:"kind" gorm:"type:varchar(20);index"` // chat | duo
	// MetaJson stores kind-specific config (e.g. duo answer/summary models).
	MetaJson string `json:"meta_json" gorm:"type:text"`
	Pinned   bool   `json:"pinned"`
	// Source is the client that created the thread: "web" | "desktop".
	// Empty on legacy rows (treated as web).
	Source string `json:"source" gorm:"type:varchar(20)"`
	// Summary is the rolling platform-generated recap of every turn up to and
	// including the message whose client_key is SummaryTailKey (seq SummarySeq).
	// Clients replace older turns with this summary when building requests.
	Summary        string `json:"summary" gorm:"type:text"`
	SummaryTailKey string `json:"summary_tail_key" gorm:"type:varchar(64)"`
	SummarySeq     int    `json:"-"`
	// MemorySeq is the highest message seq already scanned for long-memory
	// extraction.
	MemorySeq int `json:"-"`
	// Revision is bumped by every agent-owned history mutation. ActiveRunId
	// fences a streaming completion so an obsolete request cannot write after
	// an edit, delete, or regeneration changed the transcript.
	Revision           int64  `json:"revision" gorm:"bigint"`
	ActiveRunId        string `json:"-" gorm:"type:varchar(64);index"`
	ActiveRunStartedAt int64  `json:"-" gorm:"bigint"`
	CreatedAt          int64  `json:"created_at" gorm:"bigint;index"`
	UpdatedAt          int64  `json:"updated_at" gorm:"bigint;index"`
}

func (PlaygroundConversation) TableName() string { return "playground_conversations" }

// PlaygroundMessage is a single turn in a conversation (normalized).
type PlaygroundMessage struct {
	Id             int `json:"id" gorm:"primaryKey;autoIncrement"`
	ConversationId int `json:"conversation_id" gorm:"not null;index"`
	UserId         int `json:"user_id" gorm:"not null;index"`
	// ParentMessageId links an assistant turn to the user turn it answers.
	// Legacy rows keep zero and are paired by sequence when first mutated.
	ParentMessageId int    `json:"parent_message_id" gorm:"index"`
	Role            string `json:"role" gorm:"type:varchar(32);not null"` // user | assistant | system
	// type:text is portable across SQLite / MySQL / PostgreSQL.
	// (MySQL TEXT is 64KB; large messages are also capped in the API layer.)
	// Do NOT use longtext — PostgreSQL rejects it (SQLSTATE 42704).
	Content string `json:"content" gorm:"type:text"`
	// ContentJson holds structured multimodal parts (OpenAI-style content array,
	// e.g. text + image_url) when a message carries more than plain text. Empty
	// for legacy/plain-text messages, in which case Content is authoritative.
	ContentJson string `json:"content_json" gorm:"type:text"`
	// Model is the engine that produced this turn (assistant) or the active
	// engine at send time (user). Empty on legacy rows.
	Model string `json:"model" gorm:"type:varchar(191)"`
	// ToolJson stores managed-tool card / source metadata for the turn.
	ToolJson string `json:"tool_json" gorm:"type:text"`
	// ClientKey is the frontend message key used for idempotent merge.
	ClientKey string `json:"client_key" gorm:"type:varchar(64)"`
	// Source is the client that wrote the turn: "web" | "desktop". Empty = web.
	Source string `json:"source" gorm:"type:varchar(20)"`
	// Status: complete | error | stopped. Empty on legacy rows means complete.
	Status         string `json:"status" gorm:"type:varchar(20)"`
	ActiveRevision int    `json:"active_revision"`
	Seq            int    `json:"seq" gorm:"not null;index"`
	CreatedAt      int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt      int64  `json:"updated_at" gorm:"bigint"`
}

func (PlaygroundMessage) TableName() string { return "playground_messages" }

// PlaygroundMessageRevision is an immutable snapshot of one user or
// assistant message. The message row mirrors the active snapshot for backward
// compatibility with older clients and gateway code.
type PlaygroundMessageRevision struct {
	Id             int    `json:"id" gorm:"primaryKey;autoIncrement"`
	MessageId      int    `json:"message_id" gorm:"not null;uniqueIndex:idx_pg_message_revision"`
	ConversationId int    `json:"conversation_id" gorm:"not null;index"`
	UserId         int    `json:"user_id" gorm:"not null;index"`
	Revision       int    `json:"revision" gorm:"not null;uniqueIndex:idx_pg_message_revision"`
	Content        string `json:"content" gorm:"type:text"`
	ContentJson    string `json:"content_json" gorm:"type:text"`
	Model          string `json:"model" gorm:"type:varchar(191)"`
	ToolJson       string `json:"tool_json" gorm:"type:text"`
	Status         string `json:"status" gorm:"type:varchar(20)"`
	CreatedAt      int64  `json:"created_at" gorm:"bigint"`
}

func (PlaygroundMessageRevision) TableName() string { return "playground_message_revisions" }

// PlaygroundAgentRun is the durable idempotency and completion-fencing record
// for one server-owned agent generation.
type PlaygroundAgentRun struct {
	Id                 string `json:"id" gorm:"type:varchar(64);primaryKey"`
	ConversationId     int    `json:"conversation_id" gorm:"not null;index"`
	UserId             int    `json:"user_id" gorm:"not null;uniqueIndex:idx_pg_agent_request"`
	RequestKey         string `json:"request_key" gorm:"type:varchar(64);not null;uniqueIndex:idx_pg_agent_request"`
	Operation          string `json:"operation" gorm:"type:varchar(32);not null"`
	UserMessageId      int    `json:"user_message_id" gorm:"index"`
	AssistantMessageId int    `json:"assistant_message_id" gorm:"index"`
	BaseRevision       int64  `json:"base_revision" gorm:"bigint"`
	Status             string `json:"status" gorm:"type:varchar(20);not null;index"`
	ErrorMessage       string `json:"error" gorm:"type:text"`
	LeaseExpiresAt     int64  `json:"lease_expires_at" gorm:"bigint;index"`
	CreatedAt          int64  `json:"created_at" gorm:"bigint"`
	UpdatedAt          int64  `json:"updated_at" gorm:"bigint"`
}

func (PlaygroundAgentRun) TableName() string { return "playground_agent_runs" }

// PlaygroundProject is a cloud-synced Studio work item (image/video/audio).
// Runs are immutable children linked via ProjectId on PlaygroundRun.
type PlaygroundProject struct {
	Id       int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId   int    `json:"user_id" gorm:"not null;index"`
	Modality string `json:"modality" gorm:"type:varchar(20);not null;index"` // image | video | audio
	Title    string `json:"title" gorm:"type:varchar(255)"`
	Model    string `json:"model" gorm:"type:varchar(191)"`
	Group    string `json:"group" gorm:"type:varchar(50)"`
	// ClientKey is the local session id used for idempotent create/merge.
	ClientKey   string `json:"client_key" gorm:"type:varchar(64);index"`
	LastPrompt     string `json:"last_prompt" gorm:"type:text"`
	PreviewURLs    string `json:"preview_urls" gorm:"type:text"` // JSON string array
	Pinned         bool   `json:"pinned" gorm:"index"`
	StoryboardJson string `json:"storyboard_json" gorm:"type:text"`
	CreatedAt      int64  `json:"created_at" gorm:"bigint;index"`
	UpdatedAt      int64  `json:"updated_at" gorm:"bigint;index"`
}

func (PlaygroundProject) TableName() string { return "playground_projects" }

// PlaygroundPersona is a reusable system prompt / role.
type PlaygroundPersona struct {
	Id           int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId       int    `json:"user_id" gorm:"not null;index"`
	Name         string `json:"name" gorm:"type:varchar(128);not null"`
	SystemPrompt string `json:"system_prompt" gorm:"type:text"`
	CreatedAt    int64  `json:"created_at" gorm:"bigint;index"`
	UpdatedAt    int64  `json:"updated_at" gorm:"bigint"`
}

func (PlaygroundPersona) TableName() string { return "playground_personas" }

// PlaygroundRun records a lightweight generation for "My works".
// When ProjectId is set, the run belongs to a Studio project timeline.
type PlaygroundRun struct {
	Id        int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId    int    `json:"user_id" gorm:"not null;index"`
	ProjectId int    `json:"project_id" gorm:"index"`                         // 0 = unscoped / legacy "My works"
	Modality  string `json:"modality" gorm:"type:varchar(20);not null;index"` // image | video | audio | chat
	Model     string `json:"model" gorm:"type:varchar(191)"`
	Prompt    string `json:"prompt" gorm:"type:text"`
	ResultURL string `json:"result_url" gorm:"type:varchar(1024)"`
	AssetId   int    `json:"asset_id" gorm:"index"` // persisted output asset, when stored
	Quota     int    `json:"quota"`
	TaskId    string `json:"task_id" gorm:"type:varchar(191);index"`
	// BatchId groups the runs produced by one studio submit (N images, a
	// multi-prompt video batch) so every client renders them as one card.
	BatchId    string `json:"batch_id" gorm:"type:varchar(64)"`
	ParamsJson string `json:"params_json" gorm:"type:text"`
	Favorite   bool   `json:"favorite" gorm:"index"`
	Tags       string `json:"tags" gorm:"type:varchar(512)"`
	Folder     string `json:"folder" gorm:"type:varchar(128);index"`
	CreatedAt  int64  `json:"created_at" gorm:"bigint;index"`
}

func (PlaygroundRun) TableName() string { return "playground_runs" }

// PlaygroundVoice stores a voice-clone reference (provider wiring optional).
type PlaygroundVoice struct {
	Id              int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId          int    `json:"user_id" gorm:"not null;index"`
	Name            string `json:"name" gorm:"type:varchar(128);not null"`
	AssetId         int    `json:"asset_id"`
	ProviderVoiceId string `json:"provider_voice_id" gorm:"type:varchar(191)"`
	Status          string `json:"status" gorm:"type:varchar(40)"` // pending_provider | ready | failed
	CreatedAt       int64  `json:"created_at" gorm:"bigint;index"`
}

func (PlaygroundVoice) TableName() string { return "playground_voices" }

// PlaygroundUploadSession is a short-lived token for QR / cross-device upload.
type PlaygroundUploadSession struct {
	Id        int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId    int    `json:"user_id" gorm:"not null;index"`
	Token     string `json:"token" gorm:"type:varchar(64);uniqueIndex;not null"`
	Kind      string `json:"kind" gorm:"type:varchar(20)"` // preferred kind filter
	ExpiresAt int64  `json:"expires_at" gorm:"bigint;index"`
	AssetId   int    `json:"asset_id"` // filled when upload completes
	CreatedAt int64  `json:"created_at" gorm:"bigint"`
}

func (PlaygroundUploadSession) TableName() string { return "playground_upload_sessions" }

// --- Asset helpers ---

func CreatePlaygroundAsset(a *PlaygroundAsset) error {
	if a.CreatedAt == 0 {
		a.CreatedAt = time.Now().Unix()
	}
	return DB.Create(a).Error
}

// SetPlaygroundAssetContentHash backfills the parse-cache key on a legacy
// asset uploaded before document parsing existed.
func SetPlaygroundAssetContentHash(id int, contentHash string) error {
	return DB.Model(&PlaygroundAsset{}).Where("id = ?", id).Update("content_hash", contentHash).Error
}

func GetPlaygroundAsset(id int, userId int) (*PlaygroundAsset, error) {
	var a PlaygroundAsset
	err := DB.Where("id = ? AND user_id = ?", id, userId).Where("upload_state IS NULL OR upload_state IN ?", []string{"", "ready"}).First(&a).Error
	if err != nil {
		return nil, err
	}
	return &a, nil
}

func GetPlaygroundAssetById(id int) (*PlaygroundAsset, error) {
	var a PlaygroundAsset
	err := DB.Where("id = ?", id).Where("upload_state IS NULL OR upload_state IN ?", []string{"", "ready"}).First(&a).Error
	if err != nil {
		return nil, err
	}
	return &a, nil
}

type PlaygroundAssetQuery struct {
	UserId       int
	Kind         string
	Source       string
	Category     string
	Tag          string
	FavoriteOnly bool
	Search       string
	Sort         string
	Offset       int
	Limit        int
}

func QueryPlaygroundAssets(q PlaygroundAssetQuery) ([]PlaygroundAsset, int64, error) {
	dbQuery := DB.Model(&PlaygroundAsset{}).Where("user_id = ?", q.UserId).
		Where("upload_state IS NULL OR upload_state IN ?", []string{"", "ready"})
	if q.Kind != "" {
		dbQuery = dbQuery.Where("kind = ?", q.Kind)
	}
	if q.Source == PlaygroundAssetSourceLibrary {
		dbQuery = dbQuery.Where("(source = ? OR source = ?)", PlaygroundAssetSourceLibrary, "")
	} else if q.Source != "" {
		dbQuery = dbQuery.Where("source = ?", q.Source)
	}
	if q.Category != "" {
		dbQuery = dbQuery.Where("category = ?", q.Category)
	}
	if q.FavoriteOnly {
		dbQuery = dbQuery.Where("favorite = ?", true)
	}
	if tag := strings.TrimSpace(q.Tag); tag != "" {
		dbQuery = dbQuery.Where("LOWER(tags) LIKE LOWER(?)", "%\""+tag+"\"%")
	}
	if search := strings.TrimSpace(q.Search); search != "" {
		like := "%" + search + "%"
		dbQuery = dbQuery.Where("(LOWER(name) LIKE LOWER(?) OR LOWER(tags) LIKE LOWER(?))", like, like)
	}
	var total int64
	if err := dbQuery.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	orderBy := "id DESC"
	switch q.Sort {
	case "oldest":
		orderBy = "id ASC"
	case "favorites":
		orderBy = "favorite DESC, id DESC"
	}
	var items []PlaygroundAsset
	err := dbQuery.Order(orderBy).Offset(q.Offset).Limit(q.Limit).Find(&items).Error
	return items, total, err
}

func ListPlaygroundAssets(userId int, kind string, source string, offset, limit int) ([]PlaygroundAsset, int64, error) {
	return QueryPlaygroundAssets(PlaygroundAssetQuery{
		UserId: userId,
		Kind:   kind,
		Source: source,
		Offset: offset,
		Limit:  limit,
	})
}

func UpdatePlaygroundAsset(a *PlaygroundAsset) error {
	return DB.Model(&PlaygroundAsset{}).
		Where("id = ? AND user_id = ?", a.Id, a.UserId).
		Updates(map[string]any{
			"name":     a.Name,
			"category": a.Category,
			"tags":     a.Tags,
			"favorite": a.Favorite,
			"width":    a.Width,
			"height":   a.Height,
			"duration": a.Duration,
		}).Error
}

func DeletePlaygroundAsset(id int, userId int) error {
	res := DB.Where("id = ? AND user_id = ?", id, userId).Delete(&PlaygroundAsset{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func playgroundAttachmentReferenced(tx *gorm.DB, id, userId int) (bool, error) {
	needle := "%/api/playground/assets/" + strconv.Itoa(id) + "/content%"
	var contentJson []string
	if err := tx.Model(&PlaygroundMessage{}).
		Where("user_id = ? AND content_json LIKE ?", userId, needle).
		Pluck("content_json", &contentJson).Error; err != nil {
		return false, err
	}
	if slices.Contains(playgroundAttachmentIDs(contentJson), id) {
		return true, nil
	}
	if err := tx.Model(&PlaygroundMessageRevision{}).
		Where("user_id = ? AND content_json LIKE ?", userId, needle).
		Pluck("content_json", &contentJson).Error; err != nil {
		return false, err
	}
	return slices.Contains(playgroundAttachmentIDs(contentJson), id), nil
}

// DeletePlaygroundAttachmentAssetIfUnreferenced protects immutable message
// revisions while still allowing abandoned or deleted-chat uploads to be
// removed. The caller owns deletion of the backing storage object after the
// database transaction commits.
func DeletePlaygroundAttachmentAssetIfUnreferenced(id, userId int) (*PlaygroundAsset, error) {
	var deleted PlaygroundAsset
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).
			Where("id = ? AND user_id = ?", id, userId).
			First(&deleted).Error; err != nil {
			return err
		}
		if deleted.Source != PlaygroundAssetSourceAttachment {
			return errors.New("asset is not a chat attachment")
		}
		referenced, err := playgroundAttachmentReferenced(tx, id, userId)
		if err != nil {
			return err
		}
		if referenced {
			return ErrPlaygroundAttachmentReferenced
		}
		return tx.Where("id = ? AND user_id = ?", id, userId).
			Delete(&PlaygroundAsset{}).Error
	})
	if err != nil {
		return nil, err
	}
	return &deleted, nil
}

// ListPlaygroundAssetsForBackfill returns assets still stored on the local
// backend (legacy empty backend or explicit "local"), ordered by id, for
// migration to R2. limit <= 0 returns all matching assets.
func ListPlaygroundAssetsForBackfill(limit int) ([]PlaygroundAsset, error) {
	var items []PlaygroundAsset
	q := DB.Where("backend = ? OR backend = ?", "local", "").
		Where("upload_state IS NULL OR upload_state IN ?", []string{"", "ready"}).
		Where("storage_key <> ?", "").
		Order("id ASC")
	if limit > 0 {
		q = q.Limit(limit)
	}
	if err := q.Find(&items).Error; err != nil {
		return nil, err
	}
	return items, nil
}

// SetPlaygroundAssetBackend updates the storage backend marker for an asset,
// optionally refreshing the public URL when the object was republished.
func SetPlaygroundAssetBackend(id int, backend, publicURL string) error {
	updates := map[string]any{"backend": backend}
	if publicURL != "" {
		updates["public_url"] = publicURL
	}
	res := DB.Model(&PlaygroundAsset{}).Where("id = ?", id).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// SetPlaygroundAssetVisibility updates publish state. Empty publicKey/publicURL
// clear the public copy metadata (unpublish).
func SetPlaygroundAssetVisibility(id, userId int, visibility, publicKey, publicURL string) error {
	res := DB.Model(&PlaygroundAsset{}).
		Where("id = ? AND user_id = ?", id, userId).
		Updates(map[string]any{
			"visibility": visibility,
			"public_key": publicKey,
			"public_url": publicURL,
		})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func playgroundAttachmentIDs(contentJson []string) []int {
	ids := make(map[int]struct{})
	for _, raw := range contentJson {
		var parts []struct {
			Type string `json:"type"`
			URL  string `json:"url"`
		}
		if raw == "" || common.UnmarshalJsonStr(raw, &parts) != nil {
			continue
		}
		for _, part := range parts {
			if part.Type != "file" {
				continue
			}
			const prefix = "/api/playground/assets/"
			const suffix = "/content"
			if !strings.HasPrefix(part.URL, prefix) || !strings.HasSuffix(part.URL, suffix) {
				continue
			}
			value := strings.TrimSuffix(strings.TrimPrefix(part.URL, prefix), suffix)
			if strings.Contains(value, "/") {
				continue
			}
			id, err := strconv.Atoi(value)
			if err == nil && id > 0 {
				ids[id] = struct{}{}
			}
		}
	}
	result := make([]int, 0, len(ids))
	for id := range ids {
		result = append(result, id)
	}
	return result
}

// --- Project helpers ---

func CreatePlaygroundProject(p *PlaygroundProject) error {
	now := time.Now().Unix()
	if p.CreatedAt == 0 {
		p.CreatedAt = now
	}
	p.UpdatedAt = now
	return DB.Create(p).Error
}

func GetPlaygroundProject(id, userId int) (*PlaygroundProject, error) {
	var p PlaygroundProject
	err := DB.Where("id = ? AND user_id = ?", id, userId).First(&p).Error
	if err != nil {
		return nil, err
	}
	return &p, nil
}

func GetPlaygroundProjectByClientKey(userId int, clientKey string) (*PlaygroundProject, error) {
	if clientKey == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var p PlaygroundProject
	err := DB.Where("user_id = ? AND client_key = ?", userId, clientKey).First(&p).Error
	if err != nil {
		return nil, err
	}
	return &p, nil
}

func ListPlaygroundProjectsSince(userId int, modality string, updatedAfter int64, offset, limit int) ([]PlaygroundProject, int64, error) {
	q := DB.Model(&PlaygroundProject{}).Where("user_id = ?", userId)
	if modality != "" {
		q = q.Where("modality = ?", modality)
	}
	if updatedAfter > 0 {
		q = q.Where("updated_at > ?", updatedAfter)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []PlaygroundProject
	err := q.Order("pinned DESC, updated_at DESC").Offset(offset).Limit(limit).Find(&items).Error
	return items, total, err
}

func ListPlaygroundProjects(userId int, modality string, offset, limit int) ([]PlaygroundProject, int64, error) {
	return ListPlaygroundProjectsSince(userId, modality, 0, offset, limit)
}

func UpdatePlaygroundProject(p *PlaygroundProject) error {
	p.UpdatedAt = time.Now().Unix()
	return DB.Model(p).Where("id = ? AND user_id = ?", p.Id, p.UserId).Updates(map[string]any{
		"title":           p.Title,
		"model":           p.Model,
		"group":           p.Group,
		"last_prompt":     p.LastPrompt,
		"preview_urls":    p.PreviewURLs,
		"pinned":          p.Pinned,
		"storyboard_json": p.StoryboardJson,
		"updated_at":      p.UpdatedAt,
	}).Error
}

func DeletePlaygroundProject(id, userId int) error {
	return DB.Transaction(func(tx *gorm.DB) error {
		// Unlink runs (keep immutable run history under "My works").
		if err := tx.Model(&PlaygroundRun{}).
			Where("project_id = ? AND user_id = ?", id, userId).
			Update("project_id", 0).Error; err != nil {
			return err
		}
		res := tx.Where("id = ? AND user_id = ?", id, userId).Delete(&PlaygroundProject{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return gorm.ErrRecordNotFound
		}
		return nil
	})
}

func ListPlaygroundRunsByProject(userId, projectId int) ([]PlaygroundRun, error) {
	var items []PlaygroundRun
	err := DB.Where("user_id = ? AND project_id = ?", userId, projectId).
		Order("id ASC").Find(&items).Error
	return items, err
}

func ListPlaygroundRunsByProjectIDs(userId int, projectIDs []int) (map[int][]PlaygroundRun, error) {
	grouped := make(map[int][]PlaygroundRun)
	if len(projectIDs) == 0 {
		return grouped, nil
	}
	var items []PlaygroundRun
	if err := DB.Where("user_id = ? AND project_id IN ?", userId, projectIDs).
		Order("id ASC").Find(&items).Error; err != nil {
		return nil, err
	}
	for _, item := range items {
		grouped[item.ProjectId] = append(grouped[item.ProjectId], item)
	}
	return grouped, nil
}

// --- Run helpers ---

type PlaygroundRunQuery struct {
	UserId       int
	Modality     string
	ProjectId    int
	Model        string
	BatchId      string
	Folder       string
	Tag          string
	FavoriteOnly bool
	Search       string
	Offset       int
	Limit        int
}

func CreatePlaygroundRun(r *PlaygroundRun) error {
	if r.CreatedAt == 0 {
		r.CreatedAt = time.Now().Unix()
	}
	return DB.Create(r).Error
}

// GetPlaygroundRunByTaskId returns the most recent run linked to an async task,
// or gorm.ErrRecordNotFound when the task did not originate from the playground.
func GetPlaygroundRunByTaskId(taskId string, userId int) (*PlaygroundRun, error) {
	if taskId == "" || userId <= 0 {
		return nil, gorm.ErrRecordNotFound
	}
	var r PlaygroundRun
	err := DB.Where("task_id = ? AND user_id = ? AND modality = ?", taskId, userId, "video").Order("id DESC").First(&r).Error
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func GetPlaygroundRun(id, userId int) (*PlaygroundRun, error) {
	var r PlaygroundRun
	err := DB.Where("id = ? AND user_id = ?", id, userId).First(&r).Error
	if err != nil {
		return nil, err
	}
	return &r, nil
}

func QueryPlaygroundRuns(q PlaygroundRunQuery) ([]PlaygroundRun, int64, error) {
	dbQuery := DB.Model(&PlaygroundRun{}).Where("user_id = ?", q.UserId)
	if q.Modality != "" {
		dbQuery = dbQuery.Where("modality = ?", q.Modality)
	}
	if q.ProjectId > 0 {
		dbQuery = dbQuery.Where("project_id = ?", q.ProjectId)
	}
	if q.Model != "" {
		dbQuery = dbQuery.Where("model = ?", q.Model)
	}
	if q.BatchId != "" {
		dbQuery = dbQuery.Where("batch_id = ?", q.BatchId)
	}
	if q.Folder != "" {
		dbQuery = dbQuery.Where("folder = ?", q.Folder)
	}
	if q.FavoriteOnly {
		dbQuery = dbQuery.Where("favorite = ?", true)
	}
	if tag := strings.TrimSpace(q.Tag); tag != "" {
		dbQuery = dbQuery.Where("LOWER(tags) LIKE LOWER(?)", "%\""+tag+"\"%")
	}
	if search := strings.TrimSpace(q.Search); search != "" {
		like := "%" + search + "%"
		dbQuery = dbQuery.Where("(LOWER(prompt) LIKE LOWER(?) OR LOWER(model) LIKE LOWER(?) OR LOWER(tags) LIKE LOWER(?))", like, like, like)
	}
	var total int64
	if err := dbQuery.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var items []PlaygroundRun
	err := dbQuery.Order("id DESC").Offset(q.Offset).Limit(q.Limit).Find(&items).Error
	return items, total, err
}

func ListPlaygroundRuns(userId int, modality string, offset, limit int) ([]PlaygroundRun, int64, error) {
	return QueryPlaygroundRuns(PlaygroundRunQuery{
		UserId:   userId,
		Modality: modality,
		Offset:   offset,
		Limit:    limit,
	})
}

func UpdatePlaygroundRun(r *PlaygroundRun) error {
	return DB.Model(&PlaygroundRun{}).
		Where("id = ? AND user_id = ?", r.Id, r.UserId).
		Updates(map[string]any{
			"favorite":   r.Favorite,
			"tags":       r.Tags,
			"folder":     r.Folder,
			"project_id": r.ProjectId,
		}).Error
}

func DeletePlaygroundRun(id, userId int) error {
	res := DB.Where("id = ? AND user_id = ?", id, userId).Delete(&PlaygroundRun{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func BatchDeletePlaygroundRuns(userId int, ids []int) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	res := DB.Where("user_id = ? AND id IN ?", userId, ids).Delete(&PlaygroundRun{})
	return res.RowsAffected, res.Error
}

// --- Voice helpers ---

func CreatePlaygroundVoice(v *PlaygroundVoice) error {
	if v.CreatedAt == 0 {
		v.CreatedAt = time.Now().Unix()
	}
	if v.Status == "" {
		v.Status = "pending_provider"
	}
	return DB.Create(v).Error
}

func ListPlaygroundVoices(userId int) ([]PlaygroundVoice, error) {
	var items []PlaygroundVoice
	err := DB.Where("user_id = ?", userId).Order("id DESC").Find(&items).Error
	return items, err
}

func DeletePlaygroundVoice(id, userId int) error {
	res := DB.Where("id = ? AND user_id = ?", id, userId).Delete(&PlaygroundVoice{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// --- Upload session helpers ---

func CreatePlaygroundUploadSession(s *PlaygroundUploadSession) error {
	if s.CreatedAt == 0 {
		s.CreatedAt = time.Now().Unix()
	}
	return DB.Create(s).Error
}

func GetPlaygroundUploadSessionByToken(token string) (*PlaygroundUploadSession, error) {
	var s PlaygroundUploadSession
	err := DB.Where("token = ?", token).First(&s).Error
	if err != nil {
		return nil, err
	}
	return &s, nil
}

// CompletePlaygroundUploadSession sets asset_id once and expires the session (one-shot).
// Returns false if the session was already completed or not found.
func CompletePlaygroundUploadSession(id, assetId int) (bool, error) {
	now := time.Now().Unix()
	res := DB.Model(&PlaygroundUploadSession{}).
		Where("id = ? AND asset_id = 0", id).
		Updates(map[string]any{
			"asset_id":   assetId,
			"expires_at": now, // invalidate immediately after first successful upload
		})
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}

// PublicPlaygroundAssetDTO strips internal storage_key from API responses.
func PublicPlaygroundAssetDTO(a *PlaygroundAsset) map[string]any {
	if a == nil {
		return nil
	}
	tags := []string{}
	if strings.TrimSpace(a.Tags) != "" {
		var parsed []string
		if err := common.UnmarshalJsonStr(a.Tags, &parsed); err == nil && parsed != nil {
			tags = parsed
		}
	}
	return map[string]any{
		"id":                a.Id,
		"user_id":           a.UserId,
		"kind":              a.Kind,
		"source":            a.Source,
		"name":              a.Name,
		"url":               a.URL,
		"visibility":        a.Visibility,
		"public_url":        a.PublicURL,
		"mime":              a.Mime,
		"size":              a.Size,
		"width":             a.Width,
		"height":            a.Height,
		"duration":          a.Duration,
		"category":          a.Category,
		"tags":              tags,
		"favorite":          a.Favorite,
		"created_at":        a.CreatedAt,
		"upload_state":      a.UploadState,
		"upload_expires_at": a.UploadExpiresAt,
	}
}

// GetPlaygroundUploadIntent is owner-scoped but deliberately includes pending
// rows. Ordinary media/document consumers must use GetPlaygroundAsset instead.
func GetPlaygroundUploadIntent(id, userID int) (*PlaygroundAsset, error) {
	var a PlaygroundAsset
	err := DB.Where("id = ? AND user_id = ?", id, userID).First(&a).Error
	return &a, err
}

// FinalizePlaygroundUploadCAS publishes only an unexpired pending intent. Each
// caller uses a unique snapshot key; a losing caller must delete its own copy.
func FinalizePlaygroundUploadCAS(id, userID int, key, mime, url string, size, now int64) (bool, error) {
	res := DB.Model(&PlaygroundAsset{}).
		Where("id = ? AND user_id = ? AND upload_state = ? AND upload_expires_at > ?", id, userID, "pending", now).
		Updates(map[string]any{"upload_state": "ready", "storage_key": key, "mime": mime, "size": size, "url": url})
	return res.RowsAffected == 1, res.Error
}

// ListExpiredPlaygroundUploads never selects ready/generated/legacy assets.
// A grace period in the caller allows PUTs started before URL expiry to drain.
func ListExpiredPlaygroundUploads(before int64, limit int) ([]PlaygroundAsset, error) {
	var assets []PlaygroundAsset
	if limit <= 0 {
		return assets, nil
	}
	err := DB.Where("upload_state = ? AND upload_expires_at > 0 AND upload_expires_at <= ?", "pending", before).
		Order("id ASC").Limit(limit).Find(&assets).Error
	return assets, err
}

func DeleteExpiredPlaygroundUpload(id int, before int64) error {
	return DB.Where("id = ? AND upload_state = ? AND upload_expires_at > 0 AND upload_expires_at <= ?", id, "pending", before).
		Delete(&PlaygroundAsset{}).Error
}
