/**
 * Install recipes for the BoxAI MCP server (Streamable HTTP at `/mcp`).
 *
 * Clients add only the URL. The server speaks MCP authorization (OAuth 2.1
 * with dynamic registration and PKCE), so the client opens a BoxAI sign-in in
 * the browser the first time and no key is ever copied. Recipes are data so
 * the install page and the homepage share one source.
 */

export const MCP_SERVER_NAME = 'boxai'

export function mcpServerUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/mcp`
}

export type McpCopy = { kind: 'command' | 'code' | 'url'; value: string }

export type McpGuideStep = {
  /** i18n source keys */
  titleKey: string
  bodyKey: string
  copy?: McpCopy
  link?: { href: string; labelKey: string }
}

export type McpClientGuide = {
  id: string
  name: string
  /** `@lobehub/icons` key for LobeIcon, or null for a neutral glyph. */
  icon: string | null
  steps: McpGuideStep[]
}

/** Cursor's install link: the server entry as base64 JSON. */
export function cursorInstallLink(
  url: string,
  name: string = MCP_SERVER_NAME
): string {
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${name}&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}`
}

/** VS Code's install link: the server entry as URL-encoded JSON. */
export function vscodeInstallLink(url: string): string {
  return `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: MCP_SERVER_NAME, type: 'http', url }))}`
}

export function mcpClientGuides(url: string): McpClientGuide[] {
  const json = (value: unknown) => JSON.stringify(value, null, 2)

  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      icon: 'ClaudeCode.Color',
      steps: [
        {
          titleKey: 'Add the server',
          bodyKey:
            'Run this once in a terminal. It adds BoxAI for every project.',
          copy: {
            kind: 'command',
            value: `claude mcp add --transport http --scope user ${MCP_SERVER_NAME} ${url}`,
          },
        },
        {
          titleKey: 'Sign in',
          bodyKey:
            'Start Claude Code, type /mcp, pick boxai and choose Authenticate. Approve in the browser.',
          copy: { kind: 'command', value: '/mcp' },
        },
      ],
    },
    {
      id: 'codex',
      name: 'Codex',
      icon: 'Codex.Color',
      steps: [
        {
          titleKey: 'Add the server',
          bodyKey: 'Run this once in a terminal.',
          copy: {
            kind: 'command',
            value: `codex mcp add ${MCP_SERVER_NAME} --url ${url}`,
          },
        },
        {
          titleKey: 'Sign in',
          bodyKey: 'Run this and approve in the browser.',
          copy: {
            kind: 'command',
            value: `codex mcp login ${MCP_SERVER_NAME}`,
          },
        },
      ],
    },
    {
      id: 'cursor',
      name: 'Cursor',
      icon: 'Cursor',
      steps: [
        {
          titleKey: 'Install in one click',
          bodyKey:
            'Open Cursor with BoxAI ready to add, or paste the entry into ~/.cursor/mcp.json.',
          link: { href: cursorInstallLink(url), labelKey: 'Add to Cursor' },
          copy: {
            kind: 'code',
            value: json({ mcpServers: { [MCP_SERVER_NAME]: { url } } }),
          },
        },
        {
          titleKey: 'Sign in',
          bodyKey:
            'In Settings → MCP, click Connect next to boxai and approve in the browser.',
        },
      ],
    },
    {
      id: 'vscode',
      name: 'VS Code',
      icon: 'Copilot.Color',
      steps: [
        {
          titleKey: 'Install in one click',
          bodyKey: 'Open VS Code with BoxAI ready to add, or run this command.',
          link: { href: vscodeInstallLink(url), labelKey: 'Add to VS Code' },
          copy: {
            kind: 'command',
            value: `code --add-mcp '${JSON.stringify({ name: MCP_SERVER_NAME, type: 'http', url })}'`,
          },
        },
        {
          titleKey: 'Sign in',
          bodyKey:
            'When VS Code asks to sign in to boxai, allow it and approve in the browser.',
        },
      ],
    },
    {
      id: 'gemini',
      name: 'Gemini CLI',
      icon: 'GeminiCLI.Color',
      steps: [
        {
          titleKey: 'Add the server',
          bodyKey: 'Run this once in a terminal.',
          copy: {
            kind: 'command',
            value: `gemini mcp add --scope user --transport http ${MCP_SERVER_NAME} ${url}`,
          },
        },
        {
          titleKey: 'Sign in',
          bodyKey:
            'Start Gemini CLI and run this, then approve in the browser.',
          copy: { kind: 'command', value: `/mcp auth ${MCP_SERVER_NAME}` },
        },
      ],
    },
    {
      id: 'claude',
      name: 'Claude',
      icon: 'Claude.Color',
      steps: [
        {
          titleKey: 'Add a custom connector',
          bodyKey:
            'In Claude (web or desktop) open Settings → Connectors → Add custom connector and paste the URL.',
          link: {
            href: 'https://claude.ai/settings/connectors',
            labelKey: 'Open Claude settings',
          },
          copy: { kind: 'url', value: url },
        },
        {
          titleKey: 'Sign in',
          bodyKey: 'Click Connect and approve in the browser.',
        },
      ],
    },
    {
      id: 'other',
      name: '',
      icon: null,
      steps: [
        {
          titleKey: 'Use the server URL',
          bodyKey:
            'Any client that supports remote MCP over Streamable HTTP works. Add this URL:',
          copy: { kind: 'url', value: url },
        },
        {
          titleKey: 'Sign in',
          bodyKey:
            'The client opens BoxAI in the browser the first time. A client without browser sign-in can send a BoxAI API key as an Authorization: Bearer header instead.',
        },
      ],
    },
  ]
}

/** The tools the server exposes (controller/connect_mcp.go). */
export const MCP_TOOLS = [
  {
    name: 'generate_image',
    kind: 'image',
    titleKey: 'Images',
    descKey: 'Generate images from text, or edit and restyle reference images.',
  },
  {
    name: 'generate_video',
    kind: 'video',
    titleKey: 'Video',
    descKey: 'Text-to-video and image-to-video, with first and last frames.',
  },
  {
    name: 'generate_speech',
    kind: 'speech',
    titleKey: 'Speech',
    descKey: 'Natural text-to-speech in many voices and languages.',
  },
  {
    name: 'generate_music',
    kind: 'music',
    titleKey: 'Music',
    descKey: 'Full songs or background tracks from a prompt, up to 10 minutes.',
  },
  {
    name: 'generate_sound_effect',
    kind: 'sound_effect',
    titleKey: 'Sound effects',
    descKey: 'Short sound effects for games, videos, and apps.',
  },
  {
    name: 'transcribe_audio',
    kind: 'transcription',
    titleKey: 'Transcription',
    descKey: 'Turn recordings and videos into text.',
  },
] as const

/** Example requests and the tools each one calls. */
export const MCP_PROMPTS = [
  {
    promptKey:
      'Draw a 16:9 cover image for this README in our brand colors and save it to docs/cover.png.',
    tools: ['generate_image'],
  },
  {
    promptKey:
      'Turn screenshot.png into a 5-second product teaser that slowly zooms in.',
    tools: ['generate_video', 'get_task'],
  },
  {
    promptKey:
      'Read the release notes aloud in a warm voice, then add 30 seconds of calm background music.',
    tools: ['generate_speech', 'generate_music'],
  },
  {
    promptKey: 'Transcribe this meeting recording and list the action items.',
    tools: ['transcribe_audio'],
  },
] as const

export const MCP_FAQ = [
  {
    qKey: 'Do I need an API key?',
    aKey: 'No. The first time your agent uses BoxAI it opens a browser sign-in. Approving creates a key named after the app in Keys, where you can limit or revoke it.',
  },
  {
    qKey: 'How is it billed?',
    aKey: 'Each generation is billed to your account at the same price as the API. Listing models, checking tasks, and checking the balance are free.',
  },
  {
    qKey: 'Do I need BoxAI Connect?',
    aKey: 'No. The MCP works on its own in any agent. Connect also routes your agents’ chat models through BoxAI and adds the MCP for you.',
  },
  {
    qKey: 'How long do result links last?',
    aKey: 'Every result is saved in your Studio library. The link in the reply is valid for at least 15 minutes; ask your agent to download files it needs to keep.',
  },
  {
    qKey: 'Why does video take a while?',
    aKey: 'Video takes minutes. The tool waits about 100 seconds, then hands your agent a task id to check later, so nothing is generated twice.',
  },
] as const
