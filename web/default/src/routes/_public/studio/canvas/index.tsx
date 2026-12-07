import { createFileRoute } from '@tanstack/react-router'

import { StudioCanvasProjects } from '@/features/workbench/components/canvas-projects'

export const Route = createFileRoute('/_public/studio/canvas/')({
  component: StudioCanvasProjects,
})
