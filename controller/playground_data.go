package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dev-fan-sophon/boxai/common"
	"github.com/dev-fan-sophon/boxai/constant"
	"github.com/dev-fan-sophon/boxai/model"
	"github.com/dev-fan-sophon/boxai/service"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// ---------- Assets ----------

// normalizePlaygroundAssetSource keeps the source filter on the known values;
// anything else is treated as unset so callers cannot inject arbitrary filters.
func normalizePlaygroundAssetSource(raw string) string {
	switch strings.TrimSpace(raw) {
	case model.PlaygroundAssetSourceLibrary:
		return model.PlaygroundAssetSourceLibrary
	case model.PlaygroundAssetSourceAttachment:
		return model.PlaygroundAssetSourceAttachment
	default:
		return ""
	}
}

func normalizePlaygroundAssetCategory(raw string) (string, bool) {
	v := strings.ToLower(strings.TrimSpace(raw))
	switch v {
	case "", "character", "style", "scene", "object", "voice", "audio", "general":
		return v, true
	default:
		return "", false
	}
}

func normalizePlaygroundTags(tags []string) string {
	if len(tags) == 0 {
		return ""
	}
	cleaned := make([]string, 0, len(tags))
	seen := make(map[string]struct{}, len(tags))
	for _, t := range tags {
		tag := strings.ReplaceAll(strings.TrimSpace(t), `"`, "")
		tag = strings.ReplaceAll(tag, "\r", "")
		tag = strings.ReplaceAll(tag, "\n", "")
		tag = truncateRunes(tag, 32)
		if tag == "" {
			continue
		}
		key := strings.ToLower(tag)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		cleaned = append(cleaned, tag)
		if len(cleaned) >= 20 {
			break
		}
	}
	if len(cleaned) == 0 {
		return ""
	}
	for len(cleaned) > 0 {
		raw, err := common.Marshal(cleaned)
		if err == nil && len(raw) <= 512 {
			return string(raw)
		}
		cleaned = cleaned[:len(cleaned)-1]
	}
	return ""
}

func normalizePlaygroundJSONText(raw string, maxBytes int, requireObject bool) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if len(trimmed) > maxBytes {
		return "", fmt.Errorf("json payload exceeds %d bytes", maxBytes)
	}
	if requireObject {
		var obj map[string]any
		if err := common.UnmarshalJsonStr(trimmed, &obj); err != nil || obj == nil {
			return "", errors.New("params_json must be a JSON object")
		}
		encoded, err := common.Marshal(obj)
		if err != nil {
			return "", errors.New("invalid params_json")
		}
		return string(encoded), nil
	}
	var val any
	if err := common.UnmarshalJsonStr(trimmed, &val); err != nil {
		return "", errors.New("invalid json payload")
	}
	encoded, err := common.Marshal(val)
	if err != nil {
		return "", errors.New("invalid json payload")
	}
	return string(encoded), nil
}

func clampAssetDimensions(width, height int, duration float64) (int, int, float64) {
	if width < 0 {
		width = 0
	} else if width > 65536 {
		width = 65536
	}
	if height < 0 {
		height = 0
	} else if height > 65536 {
		height = 65536
	}
	if math.IsNaN(duration) || math.IsInf(duration, 0) || duration < 0 {
		duration = 0
	} else if duration > 86400 {
		duration = 86400
	}
	return width, height, duration
}

func UploadPlaygroundAsset(c *gin.Context) {
	userId := c.GetInt("id")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, service.PlaygroundAssetMaxVideoBytes+(1<<20))
	if err := c.Request.ParseMultipartForm(8 << 20); err != nil {
		common.ApiError(c, err)
		return
	}
	file, err := c.FormFile("file")
	if err != nil {
		common.ApiErrorMsg(c, "file is required")
		return
	}
	// declared MIME is only a hint — SavePlaygroundAssetFile sniffs content
	declared := file.Header.Get("Content-Type")
	if declared == "" {
		declared = "application/octet-stream"
	}
	// optional kind filter: reject after sniff if kind mismatches (no MIME coercion)
	wantKind := strings.TrimSpace(c.PostForm("kind"))
	source := normalizePlaygroundAssetSource(c.PostForm("source"))
	if source == "" {
		source = model.PlaygroundAssetSourceLibrary
	}
	category, ok := normalizePlaygroundAssetCategory(c.PostForm("category"))
	if !ok {
		common.ApiErrorMsg(c, "invalid asset category")
		return
	}
	width, _ := strconv.Atoi(strings.TrimSpace(c.PostForm("width")))
	height, _ := strconv.Atoi(strings.TrimSpace(c.PostForm("height")))
	duration, _ := strconv.ParseFloat(strings.TrimSpace(c.PostForm("duration")), 64)
	width, height, duration = clampAssetDimensions(width, height, duration)
	var rawTags []string
	if rawTagsField := strings.TrimSpace(c.PostForm("tags")); rawTagsField != "" {
		if strings.HasPrefix(rawTagsField, "[") {
			_ = common.UnmarshalJsonStr(rawTagsField, &rawTags)
		} else {
			rawTags = strings.Split(rawTagsField, ",")
		}
	}
	tags := normalizePlaygroundTags(rawTags)

	// pre-check size against largest cap; precise cap applied after kind sniff
	if file.Size > service.PlaygroundAssetMaxVideoBytes {
		common.ApiErrorMsg(c, fmt.Sprintf("file exceeds size limit (%d bytes)", service.PlaygroundAssetMaxVideoBytes))
		return
	}
	src, err := file.Open()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	defer src.Close()

	storageKey, backend, mimeType, kind, contentHash, err := service.SavePlaygroundAssetFile(c.Request.Context(), userId, file.Filename, declared, src, file.Size)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if wantKind != "" && wantKind != kind {
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiErrorMsg(c, "file kind does not match requested kind")
		return
	}
	asset := &model.PlaygroundAsset{
		UserId:      userId,
		Kind:        kind,
		Source:      source,
		Name:        filepath.Base(file.Filename),
		StorageKey:  storageKey,
		Backend:     backend,
		Mime:        mimeType,
		Size:        file.Size,
		Width:       width,
		Height:      height,
		Duration:    duration,
		Category:    category,
		Tags:        tags,
		ContentHash: contentHash,
	}
	if err := model.CreatePlaygroundAsset(asset); err != nil {
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiError(c, err)
		return
	}
	if kind == "document" && service.IsPlaygroundPlainTextMime(mimeType) {
		parse, parseErr := service.RunPlaygroundDocumentParse(c.Request.Context(), asset, nil)
		if parseErr != nil || parse.Status == model.PlaygroundParseStatusFailed {
			service.DeletePlaygroundAssetFile(backend, storageKey)
			_ = model.DeletePlaygroundAsset(asset.Id, userId)
			if parseErr != nil {
				common.ApiError(c, parseErr)
			} else {
				common.ApiErrorMsg(c, parse.ErrorMessage)
			}
			return
		}
	}
	asset.URL = playgroundAssetContentURL(asset.Id)
	_ = model.DB.Model(asset).Update("url", asset.URL).Error
	common.ApiSuccess(c, model.PublicPlaygroundAssetDTO(asset))
}

func ImportPlaygroundAsset(c *gin.Context) {
	userId := c.GetInt("id")
	var body struct {
		SourceURL string   `json:"source_url"`
		Kind      string   `json:"kind"`
		Name      string   `json:"name"`
		Width     int      `json:"width"`
		Height    int      `json:"height"`
		Duration  float64  `json:"duration"`
		Category  string   `json:"category"`
		Tags      []string `json:"tags"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiError(c, err)
		return
	}
	body.Kind = strings.TrimSpace(body.Kind)
	if body.Kind != "image" && body.Kind != "video" && body.Kind != "audio" {
		common.ApiErrorMsg(c, "invalid asset kind")
		return
	}
	category, ok := normalizePlaygroundAssetCategory(body.Category)
	if !ok {
		common.ApiErrorMsg(c, "invalid asset category")
		return
	}
	body.SourceURL = strings.TrimSpace(body.SourceURL)
	parsedSource, err := url.Parse(body.SourceURL)
	if err != nil || len(body.SourceURL) > 8192 || parsedSource.Host == "" ||
		(parsedSource.Scheme != "http" && parsedSource.Scheme != "https") {
		common.ApiErrorMsg(c, "invalid source URL")
		return
	}
	asset, err := service.PersistPlaygroundOutput(c.Request.Context(), userId, body.Kind, body.SourceURL)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if asset == nil {
		common.ApiErrorMsg(c, "source URL is not persistable")
		return
	}
	asset.URL = playgroundAssetContentURL(asset.Id)
	if name := strings.TrimSpace(body.Name); name != "" {
		asset.Name = truncateRunes(name, 255)
	}
	if body.Width != 0 {
		asset.Width = body.Width
	}
	if body.Height != 0 {
		asset.Height = body.Height
	}
	if body.Duration != 0 {
		asset.Duration = body.Duration
	}
	asset.Width, asset.Height, asset.Duration = clampAssetDimensions(asset.Width, asset.Height, asset.Duration)
	if category != "" {
		asset.Category = category
	}
	if len(body.Tags) > 0 {
		asset.Tags = normalizePlaygroundTags(body.Tags)
	}
	if err := model.DB.Model(asset).Updates(map[string]any{
		"url":      asset.URL,
		"name":     asset.Name,
		"width":    asset.Width,
		"height":   asset.Height,
		"duration": asset.Duration,
		"category": asset.Category,
		"tags":     asset.Tags,
	}).Error; err != nil {
		service.DeletePlaygroundAssetFile(asset.Backend, asset.StorageKey)
		_ = model.DeletePlaygroundAsset(asset.Id, userId)
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, model.PublicPlaygroundAssetDTO(asset))
}

func ListPlaygroundAssets(c *gin.Context) {
	userId := c.GetInt("id")
	pageInfo := common.GetPageQuery(c)
	kind := strings.TrimSpace(c.Query("kind"))
	source := normalizePlaygroundAssetSource(c.Query("source"))
	category, ok := normalizePlaygroundAssetCategory(c.Query("category"))
	if !ok {
		common.ApiErrorMsg(c, "invalid asset category")
		return
	}
	favRaw := strings.TrimSpace(c.Query("favorite"))
	favoriteOnly := favRaw == "1" || strings.EqualFold(favRaw, "true")
	tag := strings.ReplaceAll(strings.TrimSpace(c.Query("tag")), `"`, "")
	items, total, err := model.QueryPlaygroundAssets(model.PlaygroundAssetQuery{
		UserId:       userId,
		Kind:         kind,
		Source:       source,
		Category:     category,
		Tag:          tag,
		FavoriteOnly: favoriteOnly,
		Search:       strings.TrimSpace(c.Query("q")),
		Sort:         strings.TrimSpace(c.Query("sort")),
		Offset:       pageInfo.GetStartIdx(),
		Limit:        pageInfo.GetPageSize(),
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	out := make([]map[string]any, 0, len(items))
	for i := range items {
		if items[i].URL == "" {
			items[i].URL = playgroundAssetContentURL(items[i].Id)
		}
		out = append(out, model.PublicPlaygroundAssetDTO(&items[i]))
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(out)
	common.ApiSuccess(c, pageInfo)
}

func UpdatePlaygroundAsset(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	asset, err := model.GetPlaygroundAsset(id, userId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "asset not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	var body struct {
		Name     *string   `json:"name"`
		Category *string   `json:"category"`
		Tags     *[]string `json:"tags"`
		Favorite *bool     `json:"favorite"`
		Width    *int      `json:"width"`
		Height   *int      `json:"height"`
		Duration *float64  `json:"duration"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiError(c, err)
		return
	}
	if body.Name != nil {
		name := strings.TrimSpace(*body.Name)
		if name == "" {
			common.ApiErrorMsg(c, "name cannot be empty")
			return
		}
		asset.Name = truncateRunes(name, 255)
	}
	if body.Category != nil {
		category, ok := normalizePlaygroundAssetCategory(*body.Category)
		if !ok {
			common.ApiErrorMsg(c, "invalid asset category")
			return
		}
		asset.Category = category
	}
	if body.Tags != nil {
		asset.Tags = normalizePlaygroundTags(*body.Tags)
	}
	if body.Favorite != nil {
		asset.Favorite = *body.Favorite
	}
	if body.Width != nil {
		asset.Width = *body.Width
	}
	if body.Height != nil {
		asset.Height = *body.Height
	}
	if body.Duration != nil {
		asset.Duration = *body.Duration
	}
	asset.Width, asset.Height, asset.Duration = clampAssetDimensions(asset.Width, asset.Height, asset.Duration)
	if err := model.UpdatePlaygroundAsset(asset); err != nil {
		common.ApiError(c, err)
		return
	}
	if asset.URL == "" {
		asset.URL = playgroundAssetContentURL(asset.Id)
	}
	common.ApiSuccess(c, model.PublicPlaygroundAssetDTO(asset))
}

func DeletePlaygroundAsset(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	asset, err := model.GetPlaygroundAsset(id, userId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "asset not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	if c.GetBool("internal_service") && asset.Source != model.PlaygroundAssetSourceAttachment {
		c.JSON(http.StatusConflict, gin.H{"success": false, "message": "asset is not a chat attachment"})
		return
	}
	if asset.Source == model.PlaygroundAssetSourceAttachment {
		deleted, err := model.DeletePlaygroundAttachmentAssetIfUnreferenced(id, userId)
		if errors.Is(err, model.ErrPlaygroundAttachmentReferenced) {
			c.JSON(http.StatusConflict, gin.H{"success": false, "message": "attachment asset is still referenced by chat history"})
			return
		}
		if err != nil {
			common.ApiError(c, err)
			return
		}
		service.DeletePlaygroundAssetFile(deleted.Backend, deleted.StorageKey)
		service.UnpublishPlaygroundAssetObject(c.Request.Context(), deleted.Backend, deleted.PublicKey)
		common.ApiSuccess(c, nil)
		return
	}
	if err := model.DeletePlaygroundAsset(id, userId); err != nil {
		common.ApiError(c, err)
		return
	}
	service.DeletePlaygroundAssetFile(asset.Backend, asset.StorageKey)
	service.UnpublishPlaygroundAssetObject(c.Request.Context(), asset.Backend, asset.PublicKey)
	common.ApiSuccess(c, nil)
}

// PublishPlaygroundAsset copies an asset to the public CDN prefix and marks it
// public, returning the updated asset.
func PublishPlaygroundAsset(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	asset, err := model.GetPlaygroundAsset(id, userId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "asset not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	publicKey, publicURL, err := service.PublishPlaygroundAssetObject(c.Request.Context(), userId, asset.Backend, asset.StorageKey, asset.Mime, asset.Size)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.SetPlaygroundAssetVisibility(id, userId, "public", publicKey, publicURL); err != nil {
		service.UnpublishPlaygroundAssetObject(c.Request.Context(), asset.Backend, publicKey)
		common.ApiError(c, err)
		return
	}
	asset.Visibility = "public"
	asset.PublicKey = publicKey
	asset.PublicURL = publicURL
	common.ApiSuccess(c, model.PublicPlaygroundAssetDTO(asset))
}

// UnpublishPlaygroundAsset removes the public copy and marks the asset private.
func UnpublishPlaygroundAsset(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	asset, err := model.GetPlaygroundAsset(id, userId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "asset not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	service.UnpublishPlaygroundAssetObject(c.Request.Context(), asset.Backend, asset.PublicKey)
	if err := model.SetPlaygroundAssetVisibility(id, userId, "private", "", ""); err != nil {
		common.ApiError(c, err)
		return
	}
	asset.Visibility = "private"
	asset.PublicKey = ""
	asset.PublicURL = ""
	common.ApiSuccess(c, model.PublicPlaygroundAssetDTO(asset))
}

// BackfillPlaygroundAssetsToR2 migrates local-backend assets to R2 (admin only).
// Query params: limit (0 = all), dry_run (true reports candidates only).
func BackfillPlaygroundAssetsToR2(c *gin.Context) {
	limit := 0
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	dryRun := c.Query("dry_run") == "true" || c.Query("dry_run") == "1"
	result, err := service.BackfillPlaygroundAssetsToR2(c.Request.Context(), limit, dryRun)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, result)
}

func GetPlaygroundAssetContent(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.Status(http.StatusBadRequest)
		return
	}
	asset, err := model.GetPlaygroundAsset(id, userId)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	// Always stream same-origin (no R2 presign 302). Private objects stay
	// behind user auth; browser fetch/download never crosses origins.
	forceDownload := c.Query("download") == "1"
	body, err := service.OpenPlaygroundAssetContentDirect(c.Request.Context(), asset.Backend, asset.StorageKey)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer body.Close()
	if asset.Mime != "" {
		c.Header("Content-Type", asset.Mime)
	}
	c.Header("X-Content-Type-Options", "nosniff")
	// Allow credentialed same-origin clients; harmless if unused.
	if origin := c.GetHeader("Origin"); origin != "" && isPlaygroundAllowedOrigin(origin) {
		c.Header("Access-Control-Allow-Origin", origin)
		c.Header("Access-Control-Allow-Credentials", "true")
		c.Header("Vary", "Origin")
		c.Header("Access-Control-Expose-Headers", "Content-Type, Content-Length, Content-Disposition")
	}
	name := asset.Name
	if name == "" {
		name = "download"
	}
	// Documents are fetched as bytes rather than rendered on our origin, with
	// one exception: PDFs may render inline (?inline=1) because the browser's
	// PDF viewer is an isolated surface that cannot script the embedding
	// origin — the same exposure class as the inline images we already serve.
	// Every other document type stays an attachment.
	inlinePdf := !forceDownload && c.Query("inline") == "1" && asset.Mime == "application/pdf"
	if inlinePdf {
		c.Header("Content-Disposition", mime.FormatMediaType("inline", map[string]string{"filename": filepath.Base(name)}))
		c.Header("Cache-Control", "private, max-age=3600")
	} else if forceDownload || asset.Kind == "document" {
		c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(name)}))
		if forceDownload {
			c.Header("Cache-Control", "private, no-store")
		} else {
			c.Header("Cache-Control", "private, max-age=3600")
		}
	} else {
		c.Header("Cache-Control", "private, max-age=3600")
	}
	c.Status(http.StatusOK)
	if _, err := io.Copy(c.Writer, body); err != nil {
		common.SysError("stream playground asset: " + err.Error())
	}
}

// isPlaygroundAllowedOrigin gates CORS reflections for playground media.
// Same-site app origins only — never reflect arbitrary Origin headers.
func isPlaygroundAllowedOrigin(origin string) bool {
	switch strings.ToLower(strings.TrimSpace(origin)) {
	case "https://you-box.com", "https://www.you-box.com":
		return true
	default:
		// Local / orb dev hosts (http loopback only).
		if strings.HasPrefix(origin, "http://127.0.0.1:") ||
			strings.HasPrefix(origin, "http://localhost:") {
			return true
		}
		return false
	}
}

func playgroundAssetContentURL(id int) string {
	if id <= 0 {
		return ""
	}
	return fmt.Sprintf("/api/playground/assets/%d/content", id)
}

// ---------- Upload session (QR-friendly) ----------

func CreatePlaygroundUploadSession(c *gin.Context) {
	userId := c.GetInt("id")
	kind := strings.TrimSpace(c.PostForm("kind"))
	if kind == "" {
		var body struct {
			Kind string `json:"kind"`
		}
		_ = c.ShouldBindJSON(&body)
		kind = body.Kind
	}
	token := strings.ReplaceAll(uuid.New().String(), "-", "")
	s := &model.PlaygroundUploadSession{
		UserId:    userId,
		Token:     token,
		Kind:      kind,
		ExpiresAt: time.Now().Add(15 * time.Minute).Unix(),
	}
	if err := model.CreatePlaygroundUploadSession(s); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"token":      s.Token,
		"expires_at": s.ExpiresAt,
		"upload_url": "/api/playground/upload-sessions/" + s.Token + "/file",
	})
}

func GetPlaygroundUploadSession(c *gin.Context) {
	userId := c.GetInt("id")
	token := c.Param("token")
	s, err := model.GetPlaygroundUploadSessionByToken(token)
	if err != nil {
		common.ApiErrorMsg(c, "session not found")
		return
	}
	// Owner-only status poll (phone uses unauthenticated POST /file with token)
	if s.UserId != userId {
		common.ApiErrorMsg(c, "session not found")
		return
	}
	if s.ExpiresAt < time.Now().Unix() && s.AssetId == 0 {
		common.ApiErrorMsg(c, "session expired")
		return
	}
	var assetDTO map[string]any
	if s.AssetId > 0 {
		asset, _ := model.GetPlaygroundAssetById(s.AssetId)
		if asset != nil {
			if asset.URL == "" {
				asset.URL = playgroundAssetContentURL(asset.Id)
			}
			// only return asset to the owning user (already checked)
			if asset.UserId == userId {
				assetDTO = model.PublicPlaygroundAssetDTO(asset)
			}
		}
	}
	common.ApiSuccess(c, gin.H{
		"token":      s.Token,
		"expires_at": s.ExpiresAt,
		"asset_id":   s.AssetId,
		"asset":      assetDTO,
	})
}

func UploadPlaygroundUploadSessionFile(c *gin.Context) {
	token := c.Param("token")
	s, err := model.GetPlaygroundUploadSessionByToken(token)
	if err != nil {
		common.ApiErrorMsg(c, "session not found")
		return
	}
	if s.AssetId != 0 {
		common.ApiErrorMsg(c, "session already used")
		return
	}
	if s.ExpiresAt < time.Now().Unix() {
		common.ApiErrorMsg(c, "session expired")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, service.PlaygroundAssetMaxVideoBytes+(1<<20))
	if err := c.Request.ParseMultipartForm(8 << 20); err != nil {
		common.ApiError(c, err)
		return
	}
	file, err := c.FormFile("file")
	if err != nil {
		common.ApiErrorMsg(c, "file is required")
		return
	}
	declared := file.Header.Get("Content-Type")
	if declared == "" {
		declared = "application/octet-stream"
	}
	if file.Size > service.PlaygroundAssetMaxVideoBytes {
		common.ApiErrorMsg(c, fmt.Sprintf("file exceeds size limit (%d bytes)", service.PlaygroundAssetMaxVideoBytes))
		return
	}
	src, err := file.Open()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	defer src.Close()
	storageKey, backend, mimeType, kind, contentHash, err := service.SavePlaygroundAssetFile(c.Request.Context(), s.UserId, file.Filename, declared, src, file.Size)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if s.Kind != "" && s.Kind != kind {
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiErrorMsg(c, "file kind does not match session")
		return
	}
	asset := &model.PlaygroundAsset{
		UserId:      s.UserId,
		Kind:        kind,
		Name:        filepath.Base(file.Filename),
		StorageKey:  storageKey,
		Backend:     backend,
		Mime:        mimeType,
		Size:        file.Size,
		ContentHash: contentHash,
	}
	if err := model.CreatePlaygroundAsset(asset); err != nil {
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiError(c, err)
		return
	}
	if kind == "document" && service.IsPlaygroundPlainTextMime(mimeType) {
		parse, parseErr := service.RunPlaygroundDocumentParse(c.Request.Context(), asset, nil)
		if parseErr != nil || parse.Status == model.PlaygroundParseStatusFailed {
			_ = model.DeletePlaygroundAsset(asset.Id, s.UserId)
			service.DeletePlaygroundAssetFile(backend, storageKey)
			if parseErr != nil {
				common.ApiError(c, parseErr)
			} else {
				common.ApiErrorMsg(c, parse.ErrorMessage)
			}
			return
		}
	}
	asset.URL = playgroundAssetContentURL(asset.Id)
	_ = model.DB.Model(asset).Update("url", asset.URL).Error
	ok, err := model.CompletePlaygroundUploadSession(s.Id, asset.Id)
	if err != nil {
		// asset already created; still report success-ish but log
		common.SysError("complete upload session: " + err.Error())
	}
	if !ok {
		// race: another upload completed first — leave orphan is bad; delete our asset
		_ = model.DeletePlaygroundAsset(asset.Id, s.UserId)
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiErrorMsg(c, "session already used")
		return
	}
	common.ApiSuccess(c, model.PublicPlaygroundAssetDTO(asset))
}

// ---------- Estimate ----------

func PlaygroundEstimate(c *gin.Context) {
	var req service.PlaygroundEstimateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiError(c, err)
		return
	}
	result := service.EstimatePlaygroundCost(req)
	common.ApiSuccess(c, result)
}

// ---------- Studio projects ----------

func ListPlaygroundProjects(c *gin.Context) {
	userId := c.GetInt("id")
	pageInfo := common.GetPageQuery(c)
	modality := strings.TrimSpace(c.Query("modality"))
	if modality != "" && modality != "image" && modality != "video" && modality != "audio" {
		common.ApiErrorMsg(c, "invalid modality")
		return
	}
	var updatedAfter int64
	if rawAfter := strings.TrimSpace(c.Query("updated_after")); rawAfter != "" {
		parsed, err := strconv.ParseInt(rawAfter, 10, 64)
		if err != nil || parsed < 0 {
			common.ApiErrorMsg(c, "invalid updated_after")
			return
		}
		updatedAfter = parsed
	}
	includeRunsRaw := strings.TrimSpace(c.Query("include_runs"))
	includeRuns := includeRunsRaw == "1" || strings.EqualFold(includeRunsRaw, "true")
	items, total, err := model.ListPlaygroundProjectsSince(userId, modality, updatedAfter, pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	if !includeRuns {
		pageInfo.SetItems(items)
		common.ApiSuccess(c, pageInfo)
		return
	}
	projectIDs := make([]int, 0, len(items))
	for _, p := range items {
		projectIDs = append(projectIDs, p.Id)
	}
	groupedRuns, err := model.ListPlaygroundRunsByProjectIDs(userId, projectIDs)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	type projectWithRuns struct {
		model.PlaygroundProject
		Runs []model.PlaygroundRun `json:"runs"`
	}
	enriched := make([]projectWithRuns, 0, len(items))
	for _, p := range items {
		runs := groupedRuns[p.Id]
		if runs == nil {
			runs = []model.PlaygroundRun{}
		}
		enriched = append(enriched, projectWithRuns{
			PlaygroundProject: p,
			Runs:              runs,
		})
	}
	pageInfo.SetItems(enriched)
	common.ApiSuccess(c, pageInfo)
}

func CreatePlaygroundProject(c *gin.Context) {
	userId := c.GetInt("id")
	var body struct {
		Modality       string   `json:"modality"`
		Title          string   `json:"title"`
		Model          string   `json:"model"`
		Group          string   `json:"group"`
		ClientKey      string   `json:"client_key"`
		LastPrompt     string   `json:"last_prompt"`
		PreviewURLs    []string `json:"preview_urls"`
		Pinned         bool     `json:"pinned"`
		StoryboardJson string   `json:"storyboard_json"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiError(c, err)
		return
	}
	mod := strings.TrimSpace(body.Modality)
	if mod != "image" && mod != "video" && mod != "audio" {
		common.ApiErrorMsg(c, "invalid modality")
		return
	}
	storyboardJson, err := normalizePlaygroundJSONText(body.StoryboardJson, 60000, false)
	if err != nil {
		common.ApiErrorMsg(c, "invalid storyboard_json")
		return
	}
	clientKey := strings.TrimSpace(body.ClientKey)
	if len(clientKey) > 64 {
		clientKey = clientKey[:64]
	}
	// Idempotent create by client_key when provided.
	if clientKey != "" {
		if existing, err := model.GetPlaygroundProjectByClientKey(userId, clientKey); err == nil {
			common.ApiSuccess(c, existing)
			return
		}
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = "Untitled project"
	}
	title = truncateRunes(title, 200)
	previewJSON := ""
	if len(body.PreviewURLs) > 0 {
		urls := make([]string, 0, len(body.PreviewURLs))
		for _, u := range body.PreviewURLs {
			safe := allowlistedResultURL(strings.TrimSpace(u))
			if safe == "" {
				continue
			}
			urls = append(urls, safe)
			if len(urls) >= 12 {
				break
			}
		}
		if len(urls) > 0 {
			if raw, err := common.Marshal(urls); err == nil {
				previewJSON = string(raw)
			}
		}
	}
	p := &model.PlaygroundProject{
		UserId:         userId,
		Modality:       mod,
		Title:          title,
		Model:          truncateRunes(strings.TrimSpace(body.Model), 191),
		Group:          truncateRunes(strings.TrimSpace(body.Group), 50),
		ClientKey:      clientKey,
		LastPrompt:     truncateRunes(body.LastPrompt, 4000),
		PreviewURLs:    previewJSON,
		Pinned:         body.Pinned,
		StoryboardJson: storyboardJson,
	}
	if err := model.CreatePlaygroundProject(p); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, p)
}

func GetPlaygroundProject(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	p, err := model.GetPlaygroundProject(id, userId)
	if err != nil {
		common.ApiErrorMsg(c, "project not found")
		return
	}
	runs, err := model.ListPlaygroundRunsByProject(userId, id)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"project": p,
		"runs":    runs,
	})
}

func UpdatePlaygroundProject(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	p, err := model.GetPlaygroundProject(id, userId)
	if err != nil {
		common.ApiErrorMsg(c, "project not found")
		return
	}
	var body struct {
		Title          *string  `json:"title"`
		Model          *string  `json:"model"`
		Group          *string  `json:"group"`
		LastPrompt     *string  `json:"last_prompt"`
		PreviewURLs    []string `json:"preview_urls"`
		Pinned         *bool    `json:"pinned"`
		StoryboardJson *string  `json:"storyboard_json"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiError(c, err)
		return
	}
	if body.Title != nil {
		p.Title = truncateRunes(strings.TrimSpace(*body.Title), 200)
	}
	if body.Model != nil {
		p.Model = truncateRunes(strings.TrimSpace(*body.Model), 191)
	}
	if body.Group != nil {
		p.Group = truncateRunes(strings.TrimSpace(*body.Group), 50)
	}
	if body.LastPrompt != nil {
		p.LastPrompt = truncateRunes(*body.LastPrompt, 4000)
	}
	if body.Pinned != nil {
		p.Pinned = *body.Pinned
	}
	if body.StoryboardJson != nil {
		storyboardJson, sbErr := normalizePlaygroundJSONText(*body.StoryboardJson, 60000, false)
		if sbErr != nil {
			common.ApiErrorMsg(c, "invalid storyboard_json")
			return
		}
		p.StoryboardJson = storyboardJson
	}
	if body.PreviewURLs != nil {
		urls := make([]string, 0, len(body.PreviewURLs))
		for _, u := range body.PreviewURLs {
			safe := allowlistedResultURL(strings.TrimSpace(u))
			if safe == "" {
				continue
			}
			urls = append(urls, safe)
			if len(urls) >= 12 {
				break
			}
		}
		if len(urls) == 0 {
			p.PreviewURLs = ""
		} else if raw, err := common.Marshal(urls); err == nil {
			p.PreviewURLs = string(raw)
		}
	}
	if err := model.UpdatePlaygroundProject(p); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, p)
}

func DeletePlaygroundProject(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	if err := model.DeletePlaygroundProject(id, userId); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "project not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// ---------- Tasks / works timeline ----------

func ListPlaygroundTasks(c *gin.Context) {
	userId := c.GetInt("id")
	pageInfo := common.GetPageQuery(c)
	queryParams := model.SyncTaskQueryParams{}
	tasks := model.TaskGetAllUserTask(userId, pageInfo.GetStartIdx(), pageInfo.GetPageSize(), queryParams)
	taskTotal := model.TaskCountAllUserTask(userId, queryParams)
	taskDtos := tasksToDto(tasks, false)

	modality := strings.TrimSpace(c.Query("modality"))
	runs, runTotal, _ := model.ListPlaygroundRuns(userId, modality, pageInfo.GetStartIdx(), pageInfo.GetPageSize())

	common.ApiSuccess(c, gin.H{
		"tasks":      taskDtos,
		"runs":       runs,
		"task_total": taskTotal,
		"run_total":  runTotal,
		// Prefer task_total/run_total; total kept as task_total for older clients.
		"total": taskTotal,
	})
}

// playgroundBatchIdPattern bounds the client-chosen studio batch key.
var playgroundBatchIdPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

func CreatePlaygroundRun(c *gin.Context) {
	userId := c.GetInt("id")
	var body struct {
		Modality  string `json:"modality"`
		Model     string `json:"model"`
		Prompt    string `json:"prompt"`
		ResultURL string `json:"result_url"`
		AssetId   int    `json:"asset_id"`
		ProjectId int    `json:"project_id"`
		// Quota from client is ignored — runs are not a billing ledger
		Quota      int             `json:"quota"`
		TaskId     string          `json:"task_id"`
		BatchId    string          `json:"batch_id"`
		ParamsJson string          `json:"params_json"`
		Params     json.RawMessage `json:"params"`
		Favorite   bool            `json:"favorite"`
		Tags       []string        `json:"tags"`
		Folder     string          `json:"folder"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiError(c, err)
		return
	}
	mod := strings.TrimSpace(body.Modality)
	switch mod {
	case "image", "video", "audio", "chat":
	default:
		common.ApiErrorMsg(c, "invalid modality")
		return
	}
	rawParams := body.ParamsJson
	if strings.TrimSpace(rawParams) == "" && len(body.Params) > 0 {
		rawParams = string(body.Params)
	}
	paramsJson, err := normalizePlaygroundJSONText(rawParams, 8192, true)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	tagsJson := normalizePlaygroundTags(body.Tags)
	folder := truncateRunes(strings.TrimSpace(body.Folder), 120)
	promptLimit := 4000
	if mod == "audio" {
		// Transcription runs keep their transcript (with timestamps) as the
		// run text; 16k runes stays inside a MySQL TEXT column (64 KiB) even
		// at 4 bytes per rune.
		promptLimit = 16000
	}
	prompt := truncateRunes(body.Prompt, promptLimit)
	resultURL := allowlistedResultURL(body.ResultURL)
	assetId := body.AssetId
	if assetId < 0 {
		common.ApiErrorMsg(c, "invalid asset id")
		return
	}
	projectId := body.ProjectId
	if projectId < 0 {
		common.ApiErrorMsg(c, "invalid project id")
		return
	}
	if projectId > 0 {
		p, err := model.GetPlaygroundProject(projectId, userId)
		if err != nil {
			common.ApiErrorMsg(c, "project not found")
			return
		}
		if mod != "chat" && p.Modality != mod {
			common.ApiErrorMsg(c, "project modality does not match run")
			return
		}
	}
	batchId := strings.TrimSpace(body.BatchId)
	if batchId != "" && !playgroundBatchIdPattern.MatchString(batchId) {
		common.ApiErrorMsg(c, "invalid batch id")
		return
	}
	taskId := strings.TrimSpace(body.TaskId)
	if len(taskId) > 191 {
		taskId = taskId[:191]
	}
	switch mod {
	case "image", "audio":
		if taskId != "" {
			common.ApiErrorMsg(c, "image and audio runs cannot reference a video task")
			return
		}
		if assetId == 0 {
			// History stores a remote reference or metadata only, not generated
			// bytes. Data/blob outputs live in the current browser tab until saved.
			resultURL = strings.TrimSpace(body.ResultURL)
			if resultURL != "" {
				parsed, err := url.Parse(resultURL)
				if err != nil || len(resultURL) > 1000 || parsed.Host == "" || parsed.User != nil ||
					(parsed.Scheme != "http" && parsed.Scheme != "https") {
					common.ApiErrorMsg(c, "invalid remote media URL")
					return
				}
			}
			break
		}
		asset, err := model.GetPlaygroundAsset(assetId, userId)
		if err != nil {
			common.ApiErrorMsg(c, "asset not found")
			return
		}
		if asset.Kind != mod {
			common.ApiErrorMsg(c, "asset kind does not match run modality")
			return
		}
		resultURL = playgroundAssetContentURL(asset.Id)
	case "video":
		if assetId != 0 || taskId == "" {
			common.ApiErrorMsg(c, "exactly one video task is required for video run")
			return
		}
		task, exists, err := model.GetByTaskId(userId, taskId)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		if !exists {
			common.ApiErrorMsg(c, "task not found")
			return
		}
		if task.Platform == "" || task.Platform == constant.TaskPlatformSuno {
			common.ApiErrorMsg(c, "task is not a video task")
			return
		}
		if task.Status == model.TaskStatusSuccess {
			// Keep a stable, owner-scoped proxy address without archiving the video.
			resultURL = "/v1/videos/" + task.TaskID + "/content"
		} else {
			resultURL = ""
		}
	case "chat":
		if assetId != 0 || taskId != "" {
			common.ApiErrorMsg(c, "chat run cannot reference media")
			return
		}
	}
	if len(resultURL) > 1000 {
		resultURL = resultURL[:1000]
	}
	run := &model.PlaygroundRun{
		UserId:     userId,
		ProjectId:  projectId,
		Modality:   mod,
		AssetId:    assetId,
		Model:      body.Model,
		Prompt:     prompt,
		ResultURL:  resultURL,
		Quota:      0, // never trust client-supplied quota
		TaskId:     taskId,
		BatchId:    batchId,
		ParamsJson: paramsJson,
		Favorite:   body.Favorite,
		Tags:       tagsJson,
		Folder:     folder,
	}
	if err := model.CreatePlaygroundRun(run); err != nil {
		common.ApiError(c, err)
		return
	}
	// Touch parent project so history sorts by latest activity.
	if projectId > 0 {
		if p, err := model.GetPlaygroundProject(projectId, userId); err == nil {
			if prompt != "" {
				p.LastPrompt = prompt
			}
			if body.Model != "" {
				p.Model = body.Model
			}
			if resultURL != "" {
				var urls []string
				if p.PreviewURLs != "" {
					_ = common.UnmarshalJsonStr(p.PreviewURLs, &urls)
				}
				urls = append(urls, resultURL)
				if len(urls) > 12 {
					urls = urls[len(urls)-12:]
				}
				if raw, err := common.Marshal(urls); err == nil {
					p.PreviewURLs = string(raw)
				}
			}
			_ = model.UpdatePlaygroundProject(p)
		}
	}
	common.ApiSuccess(c, run)
}

func ListPlaygroundRuns(c *gin.Context) {
	userId := c.GetInt("id")
	pageInfo := common.GetPageQuery(c)
	modality := strings.TrimSpace(c.Query("modality"))
	if modality != "" && modality != "image" && modality != "video" && modality != "audio" && modality != "chat" {
		common.ApiErrorMsg(c, "invalid modality")
		return
	}
	var projectId int
	if rawProj := strings.TrimSpace(c.Query("project_id")); rawProj != "" {
		parsed, err := strconv.Atoi(rawProj)
		if err != nil || parsed < 0 {
			common.ApiErrorMsg(c, "invalid project id")
			return
		}
		projectId = parsed
	}
	favRaw := strings.TrimSpace(c.Query("favorite"))
	favoriteOnly := favRaw == "1" || strings.EqualFold(favRaw, "true")
	tag := strings.ReplaceAll(strings.TrimSpace(c.Query("tag")), `"`, "")
	items, total, err := model.QueryPlaygroundRuns(model.PlaygroundRunQuery{
		UserId:       userId,
		Modality:     modality,
		ProjectId:    projectId,
		Model:        strings.TrimSpace(c.Query("model")),
		BatchId:      strings.TrimSpace(c.Query("batch_id")),
		Folder:       strings.TrimSpace(c.Query("folder")),
		Tag:          tag,
		FavoriteOnly: favoriteOnly,
		Search:       strings.TrimSpace(c.Query("q")),
		Offset:       pageInfo.GetStartIdx(),
		Limit:        pageInfo.GetPageSize(),
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(items)
	common.ApiSuccess(c, pageInfo)
}

func UpdatePlaygroundRun(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	run, err := model.GetPlaygroundRun(id, userId)
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "run not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	var body struct {
		Favorite  *bool     `json:"favorite"`
		Tags      *[]string `json:"tags"`
		Folder    *string   `json:"folder"`
		ProjectId *int      `json:"project_id"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiError(c, err)
		return
	}
	if body.Favorite != nil {
		run.Favorite = *body.Favorite
	}
	if body.Tags != nil {
		run.Tags = normalizePlaygroundTags(*body.Tags)
	}
	if body.Folder != nil {
		run.Folder = truncateRunes(strings.TrimSpace(*body.Folder), 120)
	}
	if body.ProjectId != nil {
		if *body.ProjectId < 0 {
			common.ApiErrorMsg(c, "invalid project id")
			return
		}
		if *body.ProjectId > 0 {
			p, err := model.GetPlaygroundProject(*body.ProjectId, userId)
			if err != nil {
				common.ApiErrorMsg(c, "project not found")
				return
			}
			if run.Modality != "chat" && p.Modality != run.Modality {
				common.ApiErrorMsg(c, "project modality does not match run")
				return
			}
		}
		run.ProjectId = *body.ProjectId
	}
	if err := model.UpdatePlaygroundRun(run); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, run)
}

func DeletePlaygroundRun(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	if err := model.DeletePlaygroundRun(id, userId); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "run not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

func BatchDeletePlaygroundRuns(c *gin.Context) {
	userId := c.GetInt("id")
	var body struct {
		Ids []int `json:"ids"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		common.ApiError(c, err)
		return
	}
	if len(body.Ids) == 0 {
		common.ApiErrorMsg(c, "ids is required")
		return
	}
	if len(body.Ids) > 200 {
		common.ApiErrorMsg(c, "too many ids")
		return
	}
	seen := make(map[int]struct{}, len(body.Ids))
	ids := make([]int, 0, len(body.Ids))
	for _, id := range body.Ids {
		if id <= 0 {
			common.ApiErrorMsg(c, "invalid id")
			return
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}
	deleted, err := model.BatchDeletePlaygroundRuns(userId, ids)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

// ---------- Voices ----------

func ListPlaygroundVoices(c *gin.Context) {
	userId := c.GetInt("id")
	items, err := model.ListPlaygroundVoices(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, items)
}

func CreatePlaygroundVoice(c *gin.Context) {
	userId := c.GetInt("id")
	name := strings.TrimSpace(c.PostForm("name"))
	if name == "" {
		name = "Voice"
	}
	name = truncateRunes(name, 128)
	file, err := c.FormFile("file")
	if err != nil {
		common.ApiErrorMsg(c, "reference audio file is required")
		return
	}
	if file.Size > service.PlaygroundAssetMaxAudioBytes {
		common.ApiErrorMsg(c, "audio exceeds size limit")
		return
	}
	declared := file.Header.Get("Content-Type")
	if declared == "" {
		declared = "application/octet-stream"
	}
	src, err := file.Open()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	defer src.Close()
	storageKey, backend, mimeType, kind, _, err := service.SavePlaygroundAssetFile(c.Request.Context(), userId, file.Filename, declared, src, file.Size)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if kind != "audio" {
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiErrorMsg(c, "audio file required")
		return
	}
	asset := &model.PlaygroundAsset{
		UserId:     userId,
		Kind:       "audio",
		Name:       filepath.Base(file.Filename),
		StorageKey: storageKey,
		Backend:    backend,
		Mime:       mimeType,
		Size:       file.Size,
	}
	if err := model.CreatePlaygroundAsset(asset); err != nil {
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiError(c, err)
		return
	}
	asset.URL = playgroundAssetContentURL(asset.Id)
	_ = model.DB.Model(asset).Update("url", asset.URL).Error

	voice := &model.PlaygroundVoice{
		UserId:  userId,
		Name:    name,
		AssetId: asset.Id,
		Status:  "pending_provider",
	}
	if err := model.CreatePlaygroundVoice(voice); err != nil {
		_ = model.DeletePlaygroundAsset(asset.Id, userId)
		service.DeletePlaygroundAssetFile(backend, storageKey)
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"voice":  voice,
		"asset":  model.PublicPlaygroundAssetDTO(asset),
		"status": voice.Status,
		"note":   "Upstream voice-clone provider is not configured; voice stored as pending_provider. See docs/playground-p1-p3.md",
	})
}

func DeletePlaygroundVoice(c *gin.Context) {
	userId := c.GetInt("id")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiErrorMsg(c, "invalid id")
		return
	}
	if err := model.DeletePlaygroundVoice(id, userId); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			common.ApiErrorMsg(c, "voice not found")
			return
		}
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// ---------- Skill kit ----------

func GetPlaygroundSkill(c *gin.Context) {
	base := strings.TrimRight(common.GetEnvOrDefaultString("SERVER_ADDRESS", ""), "/")
	if base == "" {
		// best-effort from request
		scheme := "https"
		if c.Request.TLS == nil {
			scheme = "http"
		}
		// honor reverse-proxy headers lightly
		if proto := c.GetHeader("X-Forwarded-Proto"); proto != "" {
			scheme = proto
		}
		host := c.Request.Host
		if host != "" {
			base = scheme + "://" + host
		} else {
			base = "https://your-box.example"
		}
	}
	md := fmt.Sprintf(`# Box AI Playground Skill Kit

Base URL: %s

## Auth
- Session cookie (web playground), or
- API key: Authorization: Bearer sk-...

## Endpoints

### Chat
POST %s/v1/chat/completions
POST %s/pg/chat/completions  (session auth)

### Images
POST %s/v1/images/generations
POST %s/pg/images/generations
POST %s/pg/images/edits

### Video
POST %s/pg/video/generations
Body may include first_frame, last_frame, input_reference, images[]

### Audio
POST %s/pg/audio/speech

### Playground data
GET/POST %s/api/playground/assets
POST %s/api/playground/estimate
GET %s/api/playground/skill

Configure models/channels in the admin console. See docs/playground-p1-p3.md.
`, base, base, base, base, base, base, base, base, base, base, base)

	format := c.Query("format")
	if format == "json" {
		common.ApiSuccess(c, gin.H{"markdown": md, "base_url": base})
		return
	}
	c.Header("Content-Type", "text/markdown; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename=\"SKILL.md\"")
	c.String(http.StatusOK, md)
}
