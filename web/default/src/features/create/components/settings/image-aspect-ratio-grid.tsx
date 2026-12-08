import { useTranslation } from 'react-i18next'

import { VisualAspectRatioGrid } from './visual-controls'

/**
 * Aspect ratio picker for aspect-based image models (Grok, Gemini): one
 * button per supported ratio with a proportional glyph, as a radio group.
 */
export function ImageAspectRatioGrid(props: {
  id: string
  ratios: string[]
  value: string | undefined
  onChange: (ratio: string) => void
}) {
  const { t } = useTranslation()
  return (
    <VisualAspectRatioGrid
      id={props.id}
      ariaLabel={t('Aspect ratio')}
      value={props.value}
      onChange={props.onChange}
      options={props.ratios.map((ratio) => ({
        value: ratio,
        label: ratio === 'auto' ? t('Auto') : ratio,
        glyphSize: ratio,
      }))}
    />
  )
}
