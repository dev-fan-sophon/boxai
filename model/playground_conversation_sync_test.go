package model

import (
	"fmt"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupPlaygroundConversationTestDB(t *testing.T) {
	t.Helper()
	old := DB
	db, err := gorm.Open(sqlite.Open("file:"+t.Name()+"?mode=memory&cache=shared"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(
		&PlaygroundConversation{},
		&PlaygroundMessage{},
		&PlaygroundMessageRevision{},
		&PlaygroundAsset{},
	))
	DB = db
	t.Cleanup(func() { DB = old })
}

func TestDeletePlaygroundAttachmentProtectsMessageAndRevisionReferences(t *testing.T) {
	setupPlaygroundConversationTestDB(t)
	conv := &PlaygroundConversation{UserId: 7}
	require.NoError(t, DB.Create(conv).Error)
	asset := &PlaygroundAsset{
		UserId: 7,
		Kind:   "document",
		Source: PlaygroundAssetSourceAttachment,
		Name:   "report.pdf",
	}
	require.NoError(t, DB.Create(asset).Error)
	contentJson := fmt.Sprintf(`[{"type":"file","url":"/api/playground/assets/%d/content","mediaType":"application/pdf"}]`, asset.Id)
	message := &PlaygroundMessage{
		ConversationId: conv.Id,
		UserId:         7,
		Role:           "user",
		ContentJson:    contentJson,
	}
	require.NoError(t, DB.Create(message).Error)
	require.NoError(t, DB.Create(&PlaygroundMessageRevision{
		MessageId:      message.Id,
		ConversationId: conv.Id,
		UserId:         7,
		Revision:       1,
		ContentJson:    contentJson,
	}).Error)

	_, err := DeletePlaygroundAttachmentAssetIfUnreferenced(asset.Id, 7)
	require.ErrorIs(t, err, ErrPlaygroundAttachmentReferenced)

	require.NoError(t, DB.Delete(message).Error)
	// Revision still references it, so deletion stays blocked.
	_, err = DeletePlaygroundAttachmentAssetIfUnreferenced(asset.Id, 7)
	require.ErrorIs(t, err, ErrPlaygroundAttachmentReferenced)

	require.NoError(t, DB.Where("message_id = ?", message.Id).Delete(&PlaygroundMessageRevision{}).Error)
	deleted, err := DeletePlaygroundAttachmentAssetIfUnreferenced(asset.Id, 7)
	require.NoError(t, err)
	assert.Equal(t, asset.Id, deleted.Id)
}

func TestDeletePlaygroundAttachmentIgnoresAssetURLInMessageText(t *testing.T) {
	setupPlaygroundConversationTestDB(t)
	conv := &PlaygroundConversation{UserId: 7}
	require.NoError(t, DB.Create(conv).Error)
	asset := &PlaygroundAsset{
		UserId: 7,
		Kind:   "document",
		Source: PlaygroundAssetSourceAttachment,
		Name:   "unused.pdf",
	}
	require.NoError(t, DB.Create(asset).Error)
	contentJson := fmt.Sprintf(`[{"type":"text","text":"See /api/playground/assets/%d/content"}]`, asset.Id)
	require.NoError(t, DB.Create(&PlaygroundMessage{
		ConversationId: conv.Id,
		UserId:         7,
		Role:           "user",
		ContentJson:    contentJson,
	}).Error)

	deleted, err := DeletePlaygroundAttachmentAssetIfUnreferenced(asset.Id, 7)
	require.NoError(t, err)
	assert.Equal(t, asset.Id, deleted.Id)
}
