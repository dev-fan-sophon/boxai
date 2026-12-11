export function normalizeModelList(models: unknown[] = []): string[] {
  return [
    ...new Set(
      (models || []).map((model) => String(model || '').trim()).filter(Boolean)
    ),
  ]
}
