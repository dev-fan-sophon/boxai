import type { TopNavLink } from "../types";

/**
 * Default public navigation links.
 *
 * Priority: Backend HeaderNavModules (via useTopNavLinks) > provided navLinks >
 * these defaults. Keep titles as English i18n source keys.
 */
export const defaultTopNavLinks: TopNavLink[] = [
  { title: "Home", href: "/" },
  { title: "Chat", href: "/playground" },
  { title: "Studio", href: "/studio", external: true },
  { title: "MCP", href: "/mcp-server" },
  { title: "Connect", href: "/connect" },
  { title: "Model Hub", href: "/pricing" },
  { title: "Docs", href: "/docs/start/getting-started" },
  { title: "Rankings", href: "/rankings" },
];
