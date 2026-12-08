import { createFileRoute, Outlet, useRouterState } from '@tanstack/react-router'

import { PublicHeader } from '@/components/layout/components/public-header'

// The header lives on the layout route so it keeps a single instance across
// public navigations; remounting it per page replayed the scroll-collapse
// animation and re-measured the nav on every route change. Studio routes render
// their own full-viewport Creative OS chrome.
function PublicRouteLayout() {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const isStudioRoute =
    pathname === '/studio' || pathname.startsWith('/studio/')

  return (
    <div className='bg-background text-foreground relative min-h-svh overflow-x-clip'>
      {!isStudioRoute && <PublicHeader />}
      <Outlet />
    </div>
  )
}

export const Route = createFileRoute('/_public')({
  component: PublicRouteLayout,
})
