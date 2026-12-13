import { ArrowRight, Bell, CheckCircle, FlowArrow, ListBullets, Minus, Plus, ShieldCheck, SquaresFour, WarningCircle } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'
import type { BoxDefinition, BoxField, BoxState } from '../api'
import { pairItems, ruleParts, stageMoves } from './workflow-diff-data'

type Change = { icon: Icon; label: string; detail?: string; before?: string; after?: string }
type Draft = Pick<NonNullable<BoxState['draft']>, 'version' | 'definition'>

export function WorkflowDiff({ state, before, draft }: { state: Pick<BoxState, 'version' | 'tasks'>; before: BoxDefinition; draft: Draft }) {
  const { t, i18n } = useTranslation()
  const after = draft.definition
  const lang = (i18n.resolvedLanguage ?? i18n.language).slice(0, 2)
  const number = new Intl.NumberFormat(lang, { maximumSignificantDigits: 21 })
  const names = (definition: BoxDefinition) => {
    const word = (label: string) => definition.translations?.[lang]?.[label] ?? (i18n.exists(label) ? t(label) : label)
    return {
      word,
      stage: (id: string) => word(definition.stages.find((item) => item.id === id)?.label ?? id),
      field: (id: string) => word(definition.fields.find((item) => item.id === id)?.label ?? id),
      role: (id: string) => {
        if (id === 'manager') return t('Manager')
        if (id === 'assignee') return t('Assignee')
        if (id === 'requester') return t('Requester')
        return word(definition.roles.find((item) => `role:${item.id}` === id)?.label ?? id)
      },
    }
  }
  const live = names(before)
  const next = names(after)
  const changes: Change[] = []
  const compare = <T,>(icon: Icon, label: string, a: T | undefined, b: T | undefined, describe: (item: T, labels: typeof live) => string, detail?: string) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return
    changes.push({ icon, label, detail, before: a !== undefined ? describe(a, live) : undefined, after: b !== undefined ? describe(b, next) : undefined })
  }
  const rules = pairItems(before.actions, after.actions)
  for (const pair of rules.pairs) {
    const a = pair.before && ruleParts(pair.before)
    const b = pair.after && ruleParts(pair.after)
    const name = b ? next.word(b.label) : live.word(a!.label)
    if (a && b) compare(ShieldCheck, t('Actions'), a.label, b.label, (value) => value)
    compare(FlowArrow, name, a?.route, b?.route, (route, n) => `${route.from.map(n.stage).join(' / ')} → ${n.stage(route.to)}`, t('Stages'))
    compare(ShieldCheck, name, a?.condition, b?.condition, (rule, n) => {
      const op = { gt: '>', gte: '≥', lt: '<', lte: '≤', in: '∈', not_in: '∉' }[rule.op]
      const value = 'values' in rule ? rule.values.map(n.word).join(' / ') : number.format(rule.value)
      return `${n.field(rule.field)} ${op} ${value}`
    }, t('Condition'))
    compare(ShieldCheck, name, a?.roles, b?.roles, (roles, n) => roles.map(n.role).join(' / '), t('Role'))
    if (a?.needs.note || b?.needs.note || a?.needs.fields.length || b?.needs.fields.length) {
      compare(ShieldCheck, name, a?.needs, b?.needs, (needs, n) => [...needs.fields.map(n.field), ...(needs.note ? [t('Note')] : [])].join(' + ') || t('None'), t('Needs'))
    }
    compare(FlowArrow, name, a?.followUp, b?.followUp, (target) => target.space ?? target.template ?? '', t('Follow-up'))
    compare(FlowArrow, name, a?.handover, b?.handover, (id, n) => n.field(id), t('Handover'))
  }
  if (rules.reordered) compare(FlowArrow, t('Actions'), before.actions, after.actions, (actions, n) => actions.map((action) => n.word(action.label)).join(' → '), t('Order'))
  for (const pair of pairItems(before.roles, after.roles).pairs) {
    compare(ShieldCheck, t('Role'), pair.before, pair.after, (role, n) => n.word(role.label))
  }

  const types = { text: t('Text'), number: t('Number'), select: t('Choice'), date: t('Date'), person: t('Person'), file: t('File') }
  const fields = pairItems(before.fields, after.fields)
  for (const pair of fields.pairs) {
    compare(ListBullets, t('Fields'), pair.before, pair.after, (field: BoxField, n) =>
      [n.word(field.label), types[field.type], field.options?.map(n.word).join(' / ')].filter(Boolean).join(' · '))
  }
  if (fields.reordered) compare(ListBullets, t('Fields'), before.fields, after.fields, (items, n) => items.map((field) => n.word(field.label)).join(' → '), t('Order'))

  const stages = pairItems(before.stages, after.stages)
  for (const pair of stages.pairs) {
    compare(FlowArrow, t('Stages'), pair.before, pair.after, (stage, n) => [
      n.word(stage.label), stage.final && t('Final'), stage.sla_days && t('This stage allows {{count}} working days', { count: stage.sla_days }),
    ].filter(Boolean).join(' · '))
  }
  if (stages.reordered || stages.pairs.some((pair) => !pair.before || !pair.after)) {
    compare(FlowArrow, t('Stages'), before.stages, after.stages, (items, n) => items.map((stage) => n.stage(stage.id)).join(' → '), t('Order'))
  }

  const views = pairItems(before.views, after.views)
  const kinds = { overview: t('Overview'), list: t('List'), board: t('Board'), due: t('Due'), calendar: t('Calendar'), stats: t('Statistics'), files: t('Files'), records: t('Records') }
  for (const pair of views.pairs) {
    compare(SquaresFour, t('Views'), pair.before, pair.after, (view, n) => {
      const group = { stage: t('Stage'), month: t('Month'), assignee: t('Assignee') }
      return [...new Set([
        n.word(view.title), kinds[view.type], view.stages?.map(n.stage).join(' / '),
        view.mine === 'assigned' && t('Assigned to me'), view.mine === 'requested' && t('Requested by me'),
        view.type === 'due' && t('in {{count}} days', { count: view.days ?? 14 }),
        view.type === 'stats' && `${view.field ? n.field(view.field) : t('Tasks')} / ${group[view.by ?? 'stage']}`,
      ].filter(Boolean))].join(' · ')
    })
  }
  if (views.reordered) compare(SquaresFour, t('Views'), before.views, after.views, (items, n) => items.map((view) => n.word(view.title)).join(' → '), t('Order'))
  compare(Bell, t('Reminders'), before.remind_days, after.remind_days, (days) => days.map((day) => day === 0 ? t('On due date') : t('{{count}} days before', { count: day })).join(' · ') || t('None'))
  compare(Bell, t('Due'), before.due_from, after.due_from, (due, n) => `${n.field(due.field)} · ${due.days < 0 ? t('{{count}} days before', { count: -due.days }) : t('{{count}} days after', { count: due.days })}`)
  compare(ListBullets, t('Title'), before.title, after.title, (title) => title)
  compare(ShieldCheck, t('Visibility'), before.privacy, after.privacy, (value) => value === 'space' ? t('All tasks') : t('Only tasks I’m involved in'))
  compare(ShieldCheck, t('Self-approval'), !!before.self_approve, !!after.self_approve, (allowed) => allowed ? t('Allowed') : t('Blocked'))

  const moves = stageMoves(before, after, state.tasks)
  return (
    <div className='@container text-[12px] leading-5 tabular-nums'>
      {changes.length ? (
        <div className='divide-y divide-ink/[0.06]'>
          <div className='grid grid-cols-2 bg-neutral-50 px-3 py-1.5 font-medium text-neutral-600 @lg:grid-cols-[30%_1fr_1fr]'>
            <span className='hidden @lg:block'>{t('Changes')}</span>
            <span>{t('In force')} · v{state.version}</span>
            <span className='pl-2 text-emerald-800'>{t('Draft')} · v{draft.version}</span>
          </div>
          {changes.map(({ icon: Glyph, label, detail, before, after }, index) => (
            <div key={index} className='grid grid-cols-2 items-center gap-y-1 px-3 py-1.5 @lg:grid-cols-[30%_1fr_1fr]'>
              <div className='col-span-2 flex items-center gap-1.5 pr-2 text-neutral-800 @lg:col-span-1'>
                <Glyph size={15} className='shrink-0 text-neutral-500' aria-hidden />
                <span className='font-medium'>{label}{detail && <span className='font-normal text-neutral-600'> · {detail}</span>}</span>
              </div>
              <div className='pr-1'>
                {before ? <del className='flex items-start gap-1 rounded-md bg-rose-50 px-1.5 py-1 text-rose-800 no-underline'><Minus size={12} weight='bold' className='mt-1 shrink-0' aria-hidden />{before}</del> : '—'}
              </div>
              <div className='pl-1'>
                {after ? <ins className='flex items-start gap-1 rounded-md bg-emerald-50 px-1.5 py-1 font-medium text-emerald-800 no-underline'><Plus size={12} weight='bold' className='mt-1 shrink-0' aria-hidden />{after}</ins> : '—'}
              </div>
            </div>
          ))}
        </div>
      ) : <p className='px-3 py-2 text-neutral-600'>{t('No workflow changes to show.')}</p>}
      <div className={`flex flex-wrap items-center gap-2 px-3 py-2.5 ${moves.length ? 'bg-amber-50 text-amber-900' : 'bg-neutral-50 text-neutral-700'}`}>
        {moves.length ? <WarningCircle size={16} weight='fill' aria-hidden /> : <CheckCircle size={16} aria-hidden />}
        <span className='font-medium'>{moves.length ? t('Stage moves on publish') : t('No stage moves')}</span>
        {moves.map((move, i) => (
          <span key={i} className='inline-flex min-w-0 items-center gap-1.5 rounded-lg bg-surface px-2 py-1 text-neutral-800'>
            <strong>{number.format(move.count)} ×</strong>{live.word(move.from)} <ArrowRight size={12} className='shrink-0' /> {next.word(move.to)}
          </span>
        ))}
        <span className='ml-auto'>{t('Based on {{count}} loaded tasks', { count: state.tasks.filter((task) => task.stage !== 'draft').length })}</span>
      </div>
    </div>
  )
}
