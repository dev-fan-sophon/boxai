import { expect, test } from 'bun:test'
import { createInstance } from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { BoxDefinition } from '../src/api'
import { WorkflowDiff } from '../src/components/workflow-diff'
import { stageMoves } from '../src/components/workflow-diff-data'

const live: BoxDefinition = {
  title: 'Expenses', privacy: 'space', remind_days: [2, 0],
  stages: [{ id: 'new', label: 'New' }, { id: 'review', label: 'Review' }, { id: 'paid', label: 'Paid', final: true }],
  fields: [{ id: 'cost', label: 'Amount', type: 'number' }, { id: 'proof', label: 'Receipt', type: 'file' }],
  roles: [{ id: 'finance', label: 'Finance' }],
  actions: [{ id: 'pay', label: 'Pay', from: ['review'], to: 'paid', by: ['manager', 'assignee'], if: { field: 'cost', op: 'gt', value: 0 } }],
  dashboard: { type: 'money', field: 'cost' },
}

test('only dropped stages move; final stages use the first final or fall back to the first stage', () => {
  const draft = { ...live, stages: [{ id: 'new', label: 'Received' }, { id: 'done', label: 'Done', final: true }] }
  const tasks = ['draft', 'new', 'review', 'paid', 'review', 'unknown'].map((stage) => ({ stage }))
  expect(stageMoves(live, draft, tasks)).toEqual([
    { from: 'Review', to: 'Received', count: 2 },
    { from: 'Paid', to: 'Done', count: 1 },
    { from: 'unknown', to: 'Received', count: 1 },
  ])
  expect(stageMoves(live, { ...draft, stages: draft.stages.slice(0, 1) }, [{ stage: 'paid' }])).toEqual([{ from: 'Paid', to: 'Received', count: 1 }])
})

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: {} } } })

function review(definition: BoxDefinition) {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <WorkflowDiff state={{ version: 1, tasks: [] }} before={live} draft={{ version: 2, definition }} />
    </I18nextProvider>
  ).replace(/<[^>]*>/g, ' ')
}

test('a single action can change its threshold, authority and evidence independently', () => {
  const text = review({
    ...live,
    actions: [{ ...live.actions[0], if: { field: 'cost', op: 'gte', value: 5000000 }, by: ['role:finance'], requires: ['proof'], note: true }],
    fields: [...live.fields, { id: 'memo', label: 'Memo', type: 'text' }],
    dashboard: { type: 'progress' }, remind_days: [1],
  })
  for (const fragment of ['Amount &gt; 0', 'Amount ≥ 5,000,000', 'Assignee / Manager', 'Finance', 'Receipt + Note', 'Memo · Text', 'Amounts by stage · Amount', 'Progress', 'On due date']) {
    expect(text).toContain(fragment)
  }
  expect(text).not.toContain('Stages')
})

test('equivalent role sets and empty requirements do not create changes', () => {
  expect(review({ ...live, actions: [{ ...live.actions[0], by: ['assignee', 'manager'], requires: [] }] })).toContain('No workflow changes to show.')
})
