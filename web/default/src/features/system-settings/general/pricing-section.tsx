import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Resolver } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { RefreshCw } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { COMMON_TIMEZONES } from '@/features/pricing/lib/billing-expr'
import { getCurrentIntlLocale } from '@/i18n/languages'

import { syncExchangeRate } from '../api'
import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import {
  SettingsForm,
  SettingsSwitchContent,
  SettingsSwitchItem,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'
import { safeNumberFieldProps } from '../utils/numeric-field'

const createPricingSchema = (t: (key: string) => string) =>
  z.object({
    USDExchangeRate: z.coerce
      .number()
      .min(0.0001, t('Exchange rate must be greater than 0')),
    USDExchangeRateSource: z.string().optional(),
    USDExchangeRateQuotedAt: z.coerce.number().optional(),
    USDExchangeRateFetchedAt: z.coerce.number().optional(),
    DisplayTokenStatEnabled: z.boolean(),
    general_setting: z.object({
      business_timezone: z.string().min(1, t('Business timezone is required')),
    }),
  })

type PricingFormValues = z.infer<ReturnType<typeof createPricingSchema>>

type PricingSectionProps = {
  defaultValues: PricingFormValues
}

function formatUnixTime(value: number | undefined): string {
  if (!value) return ''
  return new Date(value * 1000).toLocaleString(getCurrentIntlLocale())
}

export function PricingSection({ defaultValues }: PricingSectionProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const updateOption = useUpdateOption()
  const syncRate = useMutation({
    mutationFn: syncExchangeRate,
    onSuccess: async (result) => {
      if (!result.success || !result.data) {
        toast.error(result.message || t('Failed to sync exchange rate'))
        return
      }
      toast.success(
        result.data.unchanged
          ? t('Exchange rate unchanged ({{rate}})', {
              rate: result.data.rate,
            })
          : t('Synced Vietcombank sell rate: {{rate}}', {
              rate: result.data.rate,
            })
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['system-options'] }),
        queryClient.invalidateQueries({ queryKey: ['status'] }),
      ])
    },
    onError: () => {
      toast.error(t('Failed to sync exchange rate'))
    },
  })

  const pricingSchema = createPricingSchema(t)

  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm<PricingFormValues>({
      resolver: zodResolver(pricingSchema) as Resolver<
        PricingFormValues,
        unknown,
        PricingFormValues
      >,
      defaultValues,
      onSubmit: async (_data, changedFields) => {
        const requests: { key: string; value: string | boolean }[] = []
        for (const [key, value] of Object.entries(changedFields)) {
          if (value === undefined || value === null) continue
          if (typeof value === 'object') continue

          let serialized: string | boolean = value as string | boolean

          if (typeof value === 'boolean') {
            serialized = String(value)
          } else if (typeof value === 'number') {
            serialized = Number.isFinite(value) ? String(value) : '0'
          }

          requests.push({
            key,
            value: serialized,
          })
        }
        if (requests.length > 0) {
          await updateOption.mutateAsync(requests)
        }
      },
    })

  return (
    <>
      <FormNavigationGuard when={isDirty} />

      <SettingsSection title={t('Pricing & Display')}>
        <Form {...form}>
          <SettingsForm onSubmit={handleSubmit}>
            <SettingsPageFormActions
              onSave={handleSubmit}
              onReset={handleReset}
              isSaving={updateOption.isPending || isSubmitting}
              isResetDisabled={!isDirty}
            />
            <FormDirtyIndicator isDirty={isDirty} />
            <FormField
              control={form.control}
              name='USDExchangeRate'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('VND per USD')}</FormLabel>
                  <div className='flex flex-col gap-2 sm:flex-row'>
                    <FormControl>
                      <Input
                        type='number'
                        step='0.01'
                        readOnly
                        disabled
                        {...safeNumberFieldProps(field)}
                      />
                    </FormControl>
                    <Button
                      type='button'
                      variant='outline'
                      disabled={syncRate.isPending}
                      onClick={() => syncRate.mutate()}
                    >
                      <RefreshCw
                        className={
                          syncRate.isPending
                            ? 'mr-2 h-4 w-4 animate-spin'
                            : 'mr-2 h-4 w-4'
                        }
                      />
                      {t('Sync from Vietcombank')}
                    </Button>
                  </div>
                  <FormDescription>
                    {t(
                      'Live Vietcombank USD sell rate. Used for VND display and bank QR amounts. Updates hourly.'
                    )}
                  </FormDescription>
                  {defaultValues.USDExchangeRateSource ||
                  defaultValues.USDExchangeRateFetchedAt ? (
                    <p className='text-muted-foreground text-xs'>
                      {[
                        defaultValues.USDExchangeRateSource,
                        defaultValues.USDExchangeRateQuotedAt
                          ? t('Quoted {{time}}', {
                              time: formatUnixTime(
                                defaultValues.USDExchangeRateQuotedAt
                              ),
                            })
                          : '',
                        defaultValues.USDExchangeRateFetchedAt
                          ? t('Fetched {{time}}', {
                              time: formatUnixTime(
                                defaultValues.USDExchangeRateFetchedAt
                              ),
                            })
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  ) : null}
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='general_setting.business_timezone'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Business timezone')}</FormLabel>
                  <Select
                    items={COMMON_TIMEZONES}
                    value={field.value}
                    onValueChange={field.onChange}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue
                          placeholder={t('Select business timezone')}
                        />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {COMMON_TIMEZONES.map((timezone) => (
                          <SelectItem
                            key={timezone.value}
                            value={timezone.value}
                          >
                            {timezone.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <FormDescription>
                    {t(
                      'Used for billing time rules and subscription quota resets.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name='DisplayTokenStatEnabled'
              render={({ field }) => (
                <SettingsSwitchItem>
                  <SettingsSwitchContent>
                    <FormLabel>{t('Display Token Statistics')}</FormLabel>
                    <FormDescription>
                      {t('Show token usage statistics in the UI')}
                    </FormDescription>
                  </SettingsSwitchContent>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </SettingsSwitchItem>
              )}
            />
          </SettingsForm>
        </Form>
      </SettingsSection>
    </>
  )
}
