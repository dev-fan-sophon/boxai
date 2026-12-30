import { CalendarBlank, CaretLeft, CaretRight, CaretUpDown, Check as CheckIcon } from '@phosphor-icons/react'
import { CalendarDay, CalendarGrid, CalendarHeading, CalendarNext, CalendarPrevious, CalendarWeekday, CalendarWeekdays, CalendarWeeks } from '@ui-sdk/react/calendar'
import { DatePicker, DatePickerContent, DatePickerInput, DatePickerTrigger } from '@ui-sdk/react/date-picker'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { Select, SelectContent, SelectItem, SelectItemText, SelectList, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/**
 * The page's own controls: flat, in the page's colours, light or dark, drawn
 * with CSS alone so they show at once wherever they are (the liquid glass is
 * kept for the few surfaces that float). UI SDK owns their behaviour and ARIA.
 */

/** An on/off switch (transitions.dev switch): the thumb overshoots on the way in and returns flat; the track colour cross-fades. */
export function Toggle(props: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <Switch
      checked={props.checked}
      onCheckedChange={(on: boolean) => props.onChange(on)}
      disabled={props.disabled}
      aria-label={props.label}
      className='group relative inline-flex h-[26px] w-[44px] shrink-0 cursor-pointer items-center rounded-full bg-neutral-200 p-[3px] outline-none transition-[background-color] duration-(--motion-swap) ease-(--motion-ease-swap) focus-visible:ring-2 focus-visible:ring-[#0a7cff]/50 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-40 data-[checked]:bg-[#0a7cff]'
    >
      <SwitchThumb className='block size-5 rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.25)] transition-[translate] duration-(--duration-fast) ease-out data-[checked]:translate-x-[18px] data-[checked]:duration-(--duration-medium) data-[checked]:ease-(--motion-ease-pop)' />
    </Switch>
  )
}

/** One of a few options, side by side; the white chip slides to the one chosen. */
export function Segmented<T extends string>(props: {
  value: T
  onChange: (value: T) => void
  options: { value: T; label: ReactNode; icon?: ReactNode }[]
  label: string
  className?: string
}) {
  return (
    <SegmentedControl
      value={props.value}
      onValueChange={(value: T | null) => value && props.onChange(value)}
      aria-label={props.label}
      className={`relative inline-flex rounded-full bg-ink/[0.06] p-[3px] ${props.className ?? ''}`}
    >
      <SegmentedControlIndicator className='absolute top-[var(--segmented-control-indicator-top)] left-[var(--segmented-control-indicator-left)] h-[var(--segmented-control-indicator-height)] w-[var(--segmented-control-indicator-width)] rounded-full bg-surface shadow-[0_1px_3px_rgba(0,0,0,0.12)] transition-[left,width] duration-(--motion-slide) ease-out motion-reduce:transition-none dark:bg-neutral-200' />
      {props.options.map((option) => (
        <SegmentedControlItem
          key={option.value}
          value={option.value}
          className='relative z-[1] flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium whitespace-nowrap text-neutral-500 outline-none transition-[color] duration-(--motion-slide) ease-out focus-visible:ring-2 focus-visible:ring-[#0a7cff]/50 data-[checked]:text-neutral-900'
        >
          {option.icon}
          {option.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  )
}

/** A choice from a list, in a small popup under the button. */
export function Picker(props: {
  value: string | null
  onChange: (value: string | null) => void
  options: { value: string; label: ReactNode; hint?: ReactNode }[]
  label: string
  placeholder?: string
  disabled?: boolean
  className?: string
}) {
  return (
    <Select value={props.value} onValueChange={(next: unknown) => props.onChange((next as string | null) ?? null)} placeholder={props.placeholder} disabled={props.disabled}>
      <SelectTrigger
        aria-label={props.label}
        className={`inline-flex h-9 min-w-0 cursor-pointer items-center justify-between gap-2 rounded-full bg-ink/[0.05] pr-2.5 pl-3.5 text-[13px] font-medium text-neutral-800 outline-none transition-[background-color] duration-(--motion-hover-out) ease-[ease] hover:bg-ink/[0.08] hover:duration-(--motion-hover-in) focus-visible:ring-2 focus-visible:ring-[#0a7cff]/50 disabled:cursor-not-allowed disabled:opacity-40 data-[placeholder]:text-neutral-400 ${props.className ?? ''}`}
      >
        <span className='min-w-0 truncate'>
          {/* The label comes from the options, since the list mounts only when it opens. */}
          <SelectValue>{props.options.find((option) => option.value === props.value)?.label ?? props.placeholder}</SelectValue>
        </span>
        <CaretUpDown size={14} className='shrink-0 text-neutral-400' />
      </SelectTrigger>
      <SelectContent
        sideOffset={6}
        className='z-50 origin-[var(--transform-origin)] transition-[opacity,scale] duration-(--motion-overlay-enter) ease-out data-[starting-style]:scale-(--scale-medium) data-[starting-style]:opacity-0 data-[ending-style]:scale-(--scale-tiny) data-[ending-style]:opacity-0 data-[ending-style]:duration-(--motion-overlay-exit) motion-reduce:transition-[opacity] min-w-[var(--anchor-width,10rem)] rounded-2xl border border-ink/[0.08] bg-surface p-1 text-[13px] text-neutral-800 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.25)] outline-none'
      >
        <SelectList className='max-h-72 overflow-y-auto outline-none'>
          {props.options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              className='group flex cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 outline-none select-none data-[highlighted]:bg-ink/[0.06]'
            >
              <span className='min-w-0 flex-1'>
                <SelectItemText className='block truncate font-medium'>{option.label}</SelectItemText>
                {option.hint && <span className='block truncate text-[12px] text-neutral-500'>{option.hint}</span>}
              </span>
              <CheckIcon size={14} className='shrink-0 text-[#0a7cff] opacity-0 group-data-[selected]:opacity-100' />
            </SelectItem>
          ))}
        </SelectList>
      </SelectContent>
    </Select>
  )
}

/** A settings group: a title, then rows on one card. */
export function Group(props: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className='box-reveal'>
      <h2 className='px-1 text-[13px] font-semibold text-neutral-900'>{props.title}</h2>
      {props.description && <p className='mt-0.5 px-1 text-[12px] text-neutral-500'>{props.description}</p>}
      <div className='mt-2.5 divide-y divide-ink/[0.06] overflow-hidden rounded-2xl border border-ink/[0.06] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)]'>
        {props.children}
      </div>
    </section>
  )
}

/** One setting: an icon, its name and what it does, and its control on the right. */
export function Row(props: { icon?: ReactNode; label: string; hint?: ReactNode; children?: ReactNode; /** Puts the control under the words: always, or where a wide one leaves them no room. */ stack?: boolean | 'phone' }) {
  const onPhone = props.stack === 'phone'
  return (
    <div className={`flex gap-3 px-4 py-3.5 ${onPhone ? 'items-center max-md:flex-col max-md:items-stretch' : props.stack ? 'flex-col' : 'items-center'}`}>
      <div className='flex min-w-0 flex-1 items-center gap-3'>
        {props.icon && <span className='flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-ink/[0.05] text-neutral-600'>{props.icon}</span>}
        <span className='min-w-0'>
          <span className='block text-[14px] font-medium text-neutral-900'>{props.label}</span>
          {props.hint && <span className='mt-0.5 block text-[12px] leading-snug text-neutral-500 [overflow-wrap:anywhere]'>{props.hint}</span>}
        </span>
      </div>
      {props.children && <div className={onPhone ? 'shrink-0 max-md:*:w-full' : props.stack ? '' : 'shrink-0'}>{props.children}</div>}
    </div>
  )
}

/** A date: type it, or pick it from a month that opens under the field. `value` and the change are ISO dates; '' is none. */
export function DateField(props: { value: string; onChange: (value: string) => void; label: string; disabled?: boolean; className?: string }) {
  const { t, i18n } = useTranslation()
  return (
    <DatePicker
      value={props.value || null}
      onValueChange={(value: unknown) => props.onChange(typeof value === 'string' ? value : '')}
      locale={i18n.language}
      weekdayFormat='narrow'
      disabled={props.disabled}
    >
      <div className={`inline-flex h-9 items-center rounded-full bg-ink/[0.05] pr-1 pl-3.5 transition-[background-color] duration-(--motion-hover-out) ease-[ease] hover:duration-(--motion-hover-in) focus-within:ring-2 focus-within:ring-[#0a7cff]/40 hover:bg-ink/[0.08] ${props.className ?? ''}`}>
        <DatePickerInput aria-label={props.label} className='w-full min-w-0 bg-transparent text-[13px] text-neutral-900 tabular-nums outline-none placeholder:text-neutral-400 disabled:opacity-40' />
        <DatePickerTrigger aria-label={t('Choose date')} className='t-press t-press--icon flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-neutral-500 hover:bg-ink/[0.06] hover:text-neutral-900 disabled:opacity-40'>
          <CalendarBlank size={14} />
        </DatePickerTrigger>
      </div>
      <DatePickerContent
        sideOffset={6}
        className='z-50 origin-[var(--transform-origin)] rounded-2xl border border-ink/[0.08] bg-surface p-3 text-[13px] text-neutral-800 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.3)] outline-none transition-[opacity,scale] duration-(--motion-overlay-enter) ease-out data-[ending-style]:scale-(--scale-tiny) data-[ending-style]:opacity-0 data-[ending-style]:duration-(--motion-overlay-exit) data-[starting-style]:scale-(--scale-medium) data-[starting-style]:opacity-0 motion-reduce:transition-[opacity]'
      >
        <div className='mb-2 flex items-center justify-between gap-2'>
          <CalendarPrevious aria-label={t('Previous month')} className='t-press t-press--icon flex size-8 cursor-pointer items-center justify-center rounded-full text-neutral-500 hover:bg-ink/[0.06] hover:text-neutral-900'>
            <CaretLeft size={14} />
          </CalendarPrevious>
          <CalendarHeading className='text-[13px] font-semibold text-neutral-900' />
          <CalendarNext aria-label={t('Next month')} className='t-press t-press--icon flex size-8 cursor-pointer items-center justify-center rounded-full text-neutral-500 hover:bg-ink/[0.06] hover:text-neutral-900'>
            <CaretRight size={14} />
          </CalendarNext>
        </div>
        <CalendarGrid className='border-collapse'>
          <CalendarWeekdays>{(index) => <CalendarWeekday index={index} className='size-9 text-center text-[11px] font-medium text-neutral-400' />}</CalendarWeekdays>
          <CalendarWeeks>
            {(cell) => (
              <CalendarDay
                value={cell.date}
                children={Number(cell.date.slice(8, 10))}
                className='size-9 cursor-pointer rounded-full text-center text-[13px] text-neutral-800 tabular-nums outline-none transition-[background-color,color] duration-(--motion-hover-out) ease-[ease] hover:bg-ink/[0.06] hover:duration-(--motion-hover-in) data-[disabled]:cursor-not-allowed data-[disabled]:opacity-30 data-[outside]:text-neutral-300 data-[selected]:bg-[#0a7cff] data-[selected]:font-semibold data-[selected]:text-white data-[today]:font-semibold data-[today]:text-[#0a7cff] data-[selected]:data-[today]:text-white focus-visible:ring-2 focus-visible:ring-[#0a7cff]/50'
              />
            )}
          </CalendarWeeks>
        </CalendarGrid>
      </DatePickerContent>
    </DatePicker>
  )
}

/** A box to tick, with its label beside it. */
export function Check(props: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode; disabled?: boolean; title?: string }) {
  return (
    <label title={props.title} className={`inline-flex items-center gap-2 text-[13px] text-neutral-700 select-none ${props.disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <input type='checkbox' checked={props.checked} disabled={props.disabled} onChange={(event) => props.onChange(event.target.checked)} className='peer sr-only' />
      <span className='flex size-[18px] shrink-0 items-center justify-center rounded-[6px] border border-ink/[0.18] bg-surface text-white transition-[background-color,border-color] duration-(--duration-quick) ease-out peer-checked:border-[#0a7cff] peer-checked:bg-[#0a7cff] peer-focus-visible:ring-2 peer-focus-visible:ring-[#0a7cff]/40 [&>svg]:scale-50 [&>svg]:opacity-0 [&>svg]:transition-[opacity,scale] [&>svg]:duration-(--duration-quick) [&>svg]:ease-out peer-checked:[&>svg]:scale-100 peer-checked:[&>svg]:opacity-100 peer-checked:[&>svg]:duration-(--motion-swap-icon) peer-checked:[&>svg]:ease-(--motion-ease-pop) motion-reduce:[&>svg]:scale-100'>
        <CheckIcon size={12} weight='bold' />
      </span>
      {props.children}
    </label>
  )
}
