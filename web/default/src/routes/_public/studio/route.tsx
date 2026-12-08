import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'

import { PublicLayout } from '@/components/layout'
import { CreateLayout } from '@/features/create'
import { getModuleAccess } from '@/lib/nav-modules'

export const Route = createFileRoute('/_public/studio')({
  beforeLoad: async ({ context }) => {
    const access = await getModuleAccess(context.queryClient, 'create')
    if (!access.enabled) throw redirect({ to: '/' })
  },
  component: CreateRouteLayout,
})

function CreateRouteLayout() {
  return (
    <PublicLayout showMainContainer={false}>
      <div className='playground-page h-dvh max-h-dvh overflow-hidden'>
        <CreateLayout>
          <Outlet />
        </CreateLayout>
      </div>
    </PublicLayout>
  )
}
