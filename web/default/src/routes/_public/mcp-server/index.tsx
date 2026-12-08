import { createFileRoute } from '@tanstack/react-router'

import { McpView } from '@/features/mcp'

export const Route = createFileRoute('/_public/mcp-server/')({
  component: McpView,
})
