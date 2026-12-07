import { createFileRoute, redirect } from '@tanstack/react-router'

// Redirect legacy /inspiration bookmarks into Studio Canvas.
export const Route = createFileRoute('/_public/inspiration')({
  beforeLoad: ({ location }) => {
    const rest = location.pathname.slice('/inspiration'.length)
    const match = /^\/(\d+)(?:\/.*)?$/.exec(rest)
    if (match) {
      throw redirect({
        to: '/studio/canvas/$projectId',
        params: { projectId: match[1] },
        replace: true,
      })
    }
    throw redirect({
      to: '/studio/canvas',
      replace: true,
    })
  },
})
