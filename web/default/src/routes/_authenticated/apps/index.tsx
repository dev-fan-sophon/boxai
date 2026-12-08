import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_authenticated/apps/')({
  beforeLoad: () => {
    throw redirect({
      to: '/apps/$app',
      params: { app: 'connect' },
      replace: true,
    })
  },
})
