import { createFileRoute } from '@tanstack/react-router'

// Parent route handles legacy /inspiration/* redirects into /studio/canvas/*.
export const Route = createFileRoute('/_public/inspiration/$')({})
