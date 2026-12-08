import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_authenticated/usage/')({
  beforeLoad: () => {
    throw redirect({
      to: '/usage/$tab',
      params: { tab: 'overview' },
      replace: true,
    })
  },
})
