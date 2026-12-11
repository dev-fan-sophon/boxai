import { useTranslation } from 'react-i18next'

import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  useDisplayCurrencyStore,
  type DisplayCurrency,
} from '@/stores/display-currency-store'

const OPTIONS = [
  { value: 'VND', label: '₫ VND' },
  { value: 'USD', label: '$ USD' },
] as const

/** Lets the viewer read every amount in VND or USD. */
export function CurrencyToggle(props: { className?: string }) {
  const { t } = useTranslation()
  const currency = useDisplayCurrencyStore((state) => state.currency)
  const setCurrency = useDisplayCurrencyStore((state) => state.setCurrency)
  return (
    <SegmentedControl<DisplayCurrency>
      size='sm'
      options={OPTIONS}
      value={currency}
      onValueChange={setCurrency}
      aria-label={t('Display currency')}
      className={props.className}
    />
  )
}
