import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import {
  SideDrawerSection,
  SideDrawerSectionHeader,
} from '@/components/drawer-layout'
import {
  ArrowRight,
  Boxes,
  Copy,
  Eraser,
  FileText,
  Gauge,
  HelpCircle,
  Plus,
  Sparkles,
} from '@/components/icons'
import { MultiSelect } from '@/components/multi-select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import {
  FIELD_DESCRIPTIONS,
  FIELD_PLACEHOLDERS,
  MODEL_FETCHABLE_TYPES,
  ROUTE_POSITION_OPTIONS,
} from '../../constants'
import type { ChannelFormValues } from '../../lib'
import type { RoutePosition } from '../../types'
import { ModelMappingEditor } from '../model-mapping-editor'
import {
  formatModelNames,
  type ModelMappingGuardrail,
} from './channel-editor-utils'

type SelectOption = { value: string; label: string }

type ChannelModelsSectionContentProps = {
  currentType: number
  isEditing: boolean
  isSubmitting: boolean
  canEditSensitive: boolean
  currentModelsArray: string[]
  modelOptions: SelectOption[]
  modelMappingGuardrail: ModelMappingGuardrail
  mappingPreviewPairs: Array<{ source: string; target: string }>
  remainingMappingCount: number
  basicModels: string[]
  allModelsList: string[]
  prefillGroups: Array<{ id: number; name: string; items: string | string[] }>
  groupOptions: SelectOption[]
  isLoadingGroups: boolean
  onModelsChange: (selected: string[]) => void
  onUpdateModels: (newModels: string[], merge?: boolean) => void
  onFillRelatedModels: () => void
  onFillAllModels: () => void
  onFetchModels: () => void
  onTestModels: () => void
  routePosition: RoutePosition
  onRoutePositionChange: (position: RoutePosition) => void
  onCopyModels: () => void
  onClearModels: () => void
  onAddPrefillGroup: (group: {
    id: number
    name: string
    items: string | string[]
  }) => void
}

export function ChannelModelsSectionContent(
  props: ChannelModelsSectionContentProps
) {
  const { t } = useTranslation()
  const form = useFormContext<ChannelFormValues>()
  const routePositionItems = ROUTE_POSITION_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.label),
  }))

  return (
    <SideDrawerSection>
      <SideDrawerSectionHeader
        title={t('Models & Groups')}
        description={t('Published models, groups, and model remapping rules.')}
        icon={<Boxes className='h-4 w-4' aria-hidden='true' />}
        iconTone='chart-4'
      />
      <div className='space-y-5'>
        <div className='border-border/60 bg-muted/10 rounded-lg border p-4'>
          <FormField
            control={form.control}
            name='models'
            render={() => (
              <FormItem className='space-y-3'>
                <div className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
                  <div className='space-y-1'>
                    <FormLabel>{t('Models *')}</FormLabel>
                    <FormDescription>
                      {t(FIELD_DESCRIPTIONS.MODELS)}
                    </FormDescription>
                  </div>
                  <Badge variant='outline' className='w-fit'>
                    {t('Selected {{count}}', {
                      count: props.currentModelsArray.length,
                    })}
                  </Badge>
                </div>
                <FormControl>
                  <MultiSelect
                    options={props.modelOptions}
                    selected={props.currentModelsArray}
                    onChange={props.onModelsChange}
                    placeholder={t('Select models or add custom ones')}
                    allowCreate
                    createLabel='Add custom model "{{value}}"'
                    maxVisibleChips={8}
                    copyChipOnClick
                  />
                </FormControl>
                {props.modelMappingGuardrail.exposedTargetModels.length > 0 && (
                  <Alert className='border-warning/25 bg-warning-subtle text-warning-subtle-foreground'>
                    <AlertDescription className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
                      <span>
                        {t('The mapped upstream model(s)')}{' '}
                        {formatModelNames(
                          props.modelMappingGuardrail.exposedTargetModels
                        )}{' '}
                        {t(
                          'are also listed here. Remove them from Models to keep the `/v1/models` response user-friendly and hide vendor-specific names.'
                        )}
                      </span>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={() => {
                          const hiddenTargets = new Set(
                            props.modelMappingGuardrail.exposedTargetModels
                          )
                          props.onUpdateModels(
                            props.currentModelsArray.filter(
                              (model) => !hiddenTargets.has(model)
                            )
                          )
                        }}
                      >
                        {t('Remove mapped targets')}
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
                <FormMessage />
              </FormItem>
            )}
          />

          <Separator className='my-4' />

          <div className='space-y-3'>
            <div>
              <p className='text-sm font-medium'>{t('Quick actions')}</p>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Use presets or upstream discovery to populate the model list faster.'
                )}
              </p>
            </div>
            <div className='flex flex-wrap gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={props.onFillRelatedModels}
                disabled={!props.basicModels.length}
              >
                <FileText className='mr-2 h-4 w-4' aria-hidden='true' />
                {t('Fill Related Models')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={props.onFillAllModels}
                disabled={!props.allModelsList.length}
              >
                <Plus className='mr-2 h-4 w-4' aria-hidden='true' />
                {t('Fill All Models')}
              </Button>
              {MODEL_FETCHABLE_TYPES.has(props.currentType) && (
                <>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    onClick={props.onFetchModels}
                    disabled={!props.isEditing && !props.canEditSensitive}
                  >
                    <Sparkles className='mr-2 h-4 w-4' aria-hidden='true' />
                    {t('Fetch from Upstream')}
                  </Button>
                  {!props.isEditing && !props.canEditSensitive && (
                    <span className='text-muted-foreground basis-full text-xs'>
                      {t('No permission to perform this action')}
                    </span>
                  )}
                </>
              )}
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={props.onTestModels}
                disabled={
                  props.currentModelsArray.length === 0 ||
                  !props.canEditSensitive
                }
              >
                <Gauge className='mr-2 h-4 w-4' aria-hidden='true' />
                {t('Test Models')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={props.onCopyModels}
                disabled={props.currentModelsArray.length === 0}
              >
                <Copy className='mr-2 h-4 w-4' aria-hidden='true' />
                {t('Copy All')}
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                onClick={props.onClearModels}
                disabled={props.currentModelsArray.length === 0}
              >
                <Eraser className='mr-2 h-4 w-4' aria-hidden='true' />
                {t('Clear All')}
              </Button>
            </div>
            <div className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
              <div className='space-y-0.5'>
                <p className='text-sm font-medium'>
                  {t('Model routes for added models')}
                </p>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Models this save adds to the channel join their model routes; models without a route get one.'
                  )}
                </p>
              </div>
              <Select
                items={routePositionItems}
                value={props.routePosition}
                onValueChange={(value) =>
                  value && props.onRoutePositionChange(value as RoutePosition)
                }
              >
                <SelectTrigger className='w-full sm:w-60'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {routePositionItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            {props.prefillGroups.length > 0 && (
              <div className='flex flex-wrap items-center gap-2'>
                <span className='text-muted-foreground text-xs'>
                  {t('Preset groups')}:
                </span>
                {props.prefillGroups.map((group) => (
                  <Button
                    key={group.id}
                    type='button'
                    variant='secondary'
                    size='sm'
                    onClick={() => props.onAddPrefillGroup(group)}
                  >
                    {group.name}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className='border-border/60 rounded-lg border p-4'>
          <FormField
            control={form.control}
            name='model_mapping'
            render={({ field }) => (
              <FormItem className='space-y-3'>
                <div className='flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between'>
                  <div className='space-y-1'>
                    <div className='flex items-center gap-2'>
                      <FormLabel className='mb-0'>
                        {t('Model Mapping')}
                      </FormLabel>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type='button'
                              variant='ghost'
                              size='icon-sm'
                              className='text-muted-foreground hover:text-foreground size-auto p-0'
                              aria-label={t('How model mapping works')}
                            />
                          }
                        >
                          <HelpCircle className='h-4 w-4' aria-hidden='true' />
                        </TooltipTrigger>
                        <TooltipContent
                          side='top'
                          align='start'
                          className='max-w-xs space-y-2 text-left'
                        >
                          <p className='text-xs font-semibold tracking-wide uppercase'>
                            {t('Request flow')}
                          </p>
                          <div className='space-y-1 font-mono text-xs'>
                            {props.mappingPreviewPairs.map((pair) => (
                              <div
                                key={`${pair.source}-${pair.target}`}
                                className='flex items-center gap-1'
                              >
                                <span>{pair.source}</span>
                                <ArrowRight
                                  className='h-3.5 w-3.5 opacity-70'
                                  aria-hidden='true'
                                />
                                <span>{pair.target}</span>
                              </div>
                            ))}
                            {props.remainingMappingCount > 0 && (
                              <div className='text-2xs opacity-70'>
                                +{props.remainingMappingCount}{' '}
                                {t('more mapping')}
                                {props.remainingMappingCount > 1 ? 's' : ''}
                              </div>
                            )}
                          </div>
                          <p className='text-2xs leading-relaxed opacity-80'>
                            {t(
                              'Users call the model on the left. The platform forwards the request to the upstream model on the right.'
                            )}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <FormDescription>
                      {t(FIELD_DESCRIPTIONS.MODEL_MAPPING)}
                    </FormDescription>
                  </div>
                </div>
                <FormControl>
                  <ModelMappingEditor
                    value={field.value || ''}
                    onChange={field.onChange}
                    disabled={props.isSubmitting}
                    sourceModelOptions={props.currentModelsArray}
                    targetModelOptions={props.modelOptions.map(
                      (option) => option.value
                    )}
                  />
                </FormControl>
                {props.modelMappingGuardrail.invalidJson && (
                  <Alert variant='destructive'>
                    <AlertDescription>
                      {t('Model Mapping must be a JSON object like')}{' '}
                      <code className='font-mono'>
                        {'{"gpt-4":"Azure-GPT4"}'}
                      </code>
                      {t('. Please fix the JSON before saving.')}
                    </AlertDescription>
                  </Alert>
                )}
                {props.modelMappingGuardrail.missingSourceModels.length > 0 && (
                  <Alert className='border-warning/25 bg-warning-subtle text-warning-subtle-foreground'>
                    <AlertDescription className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
                      <span>
                        {t('Add')}{' '}
                        {formatModelNames(
                          props.modelMappingGuardrail.missingSourceModels
                        )}{' '}
                        {t(
                          'to the Models list so users can use them before the mapping sends traffic upstream.'
                        )}
                      </span>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={() => {
                          props.onUpdateModels([
                            ...props.currentModelsArray,
                            ...props.modelMappingGuardrail.missingSourceModels,
                          ])
                        }}
                      >
                        {t('Add missing models')}
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
        </div>

        <div className='border-border/60 rounded-lg border p-4'>
          <FormField
            control={form.control}
            name='group'
            render={({ field }) => (
              <FormItem className='space-y-3'>
                <div className='space-y-1'>
                  <FormLabel>{t('Groups *')}</FormLabel>
                  <FormDescription>
                    {t(FIELD_DESCRIPTIONS.GROUP)}
                  </FormDescription>
                </div>
                <FormControl>
                  {props.isLoadingGroups ? (
                    <Skeleton className='h-10 w-full' />
                  ) : (
                    <MultiSelect
                      options={props.groupOptions}
                      selected={field.value}
                      onChange={field.onChange}
                      placeholder={t(FIELD_PLACEHOLDERS.GROUP)}
                    />
                  )}
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
      </div>
    </SideDrawerSection>
  )
}
