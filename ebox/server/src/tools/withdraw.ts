import { defineTool } from '@earendil-works/pi-durable'

import { BoxProblem } from '../box.ts'
import { knownUser } from '../gateway.ts'
import { SpaceProblem } from '../spaces.ts'
import { findThread, speakerOf } from '../store.ts'
import { withdrawFile } from '../withdraw.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/** Taking back a file by saying so, with the rights of whoever says it. */
export function withdrawTool(thread: { id: string; user_id: number }) {
  return defineTool({
    name: 'withdraw_file',
    description:
      'Take back a file sent in this conversation, when the person writing now says it was sent by mistake or asks to delete it. It leaves the conversation, the desk’s folder, and the fields that held it. A file a decision already rested on is only marked void. People take back their own files; a desk’s managers any.',
    parameters: { type: 'object', properties: { name: { type: 'string', description: 'The file’s exact name in this conversation' } }, required: ['name'] } as const,
    replay: 'unsafe',
    execute: async ({ name }) => {
      const user = knownUser(speakerOf(thread))
      if (!user) return text('Their access could not be checked just now. Ask them to use the button beside the file.', true)
      try {
        const file = await withdrawFile(user, findThread(thread.id)!, { name: String(name ?? '') })
        return text(file.voided ? `${file.name} is marked void: a decision already rested on it, so its record stays. Do not use it any more.` : `${file.name} is taken back. Do not use or repeat what it said.`)
      } catch (error) {
        if (error instanceof BoxProblem || error instanceof SpaceProblem) return text(error.message, true)
        throw error
      }
    },
  })
}
