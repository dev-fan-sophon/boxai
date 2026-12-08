/**
 * Data URLs are stripped before the store is persisted, so a reloaded session
 * only carries asset ids. Cache the refetched bytes for the tab lifetime: every
 * later turn replays the same attachment.
 */
const dataUrlByAssetId = new Map<number, string>()

export function rememberAttachmentAsset(
  assetId: number,
  dataUrl: string
): void {
  dataUrlByAssetId.set(assetId, dataUrl)
}
