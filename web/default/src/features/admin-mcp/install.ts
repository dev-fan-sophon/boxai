/**
 * Install recipes for BoxAI Admin MCP (Streamable HTTP at `/admin-mcp`).
 *
 * It is a separate server from the user MCP at `/mcp`: its own name, URL and
 * sign-in, which only an administrator can approve. Clients add the URL and
 * open BoxAI in the browser on first use; no key is copied.
 */

export const ADMIN_MCP_SERVER_NAME = 'boxai-admin'

export function adminMcpServerUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/admin-mcp`
}

export type AdminMcpRecipe = {
  id: string
  name: string
  /** `@lobehub/icons` key for LobeIcon, or null for a neutral glyph. */
  icon: string | null
  /** i18n source key */
  hintKey: string
  copy: string
  link?: { href: string; labelKey: string }
}

export function adminMcpRecipes(url: string): AdminMcpRecipe[] {
  const name = ADMIN_MCP_SERVER_NAME
  return [
    {
      id: 'claude-code',
      name: 'Claude Code',
      icon: 'ClaudeCode.Color',
      hintKey:
        'Run once, then type /mcp in Claude Code, pick boxai-admin and choose Authenticate.',
      copy: `claude mcp add --transport http --scope user ${name} ${url}`,
    },
    {
      id: 'codex',
      name: 'Codex',
      icon: 'Codex.Color',
      hintKey: 'Run both commands and approve in the browser.',
      copy: `codex mcp add ${name} --url ${url}\ncodex mcp login ${name}`,
    },
    {
      id: 'cursor',
      name: 'Cursor',
      icon: 'Cursor',
      hintKey:
        'Add it in one click, or paste into ~/.cursor/mcp.json, then click Connect in Settings → MCP.',
      copy: JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2),
      link: {
        href: `cursor://anysphere.cursor-deeplink/mcp/install?name=${name}&config=${encodeURIComponent(btoa(JSON.stringify({ url })))}`,
        labelKey: 'Add to Cursor',
      },
    },
    {
      id: 'amp',
      name: 'Amp',
      icon: null,
      hintKey: 'Run once; Amp opens BoxAI in the browser the first time.',
      copy: `amp mcp add ${name} ${url}`,
    },
    {
      id: 'other',
      name: 'URL',
      icon: null,
      hintKey:
        'Any client with remote MCP over Streamable HTTP and OAuth sign-in works.',
      copy: url,
    },
  ]
}

/** The tools the server exposes (controller/admin_mcp.go). */
export const ADMIN_MCP_TOOLS = [
  {
    name: 'search',
    descKey: 'Find the admin operations you may run',
  },
  { name: 'docs', descKey: 'Show how to call one operation' },
  {
    name: 'execute_read',
    descKey: 'Read channels, logs, users and monitoring',
  },
  { name: 'execute', descKey: 'Edit channels, routing and models' },
  {
    name: 'execute_confirmed',
    descKey: 'Deletes, bulk, money and system changes, after your approval',
  },
  {
    name: 'secret_input',
    descKey: 'Enter an API key in a BoxAI dialog, never in the chat',
  },
  {
    name: 'secret_reveal',
    descKey: 'View a channel key in your browser after 2FA',
  },
] as const
