import { useMemo } from "react";

import { useStatus } from "@/hooks/use-status";
import { parseHeaderNavModulesFromStatus } from "@/lib/nav-modules";
import { useAuthStore } from "@/stores/auth-store";

export type TopNavLink = {
  title: string;
  href: string;
  disabled?: boolean;
  requiresAuth?: boolean;
  external?: boolean;
};

/**
 * Generate top navigation links based on HeaderNavModules configuration from backend /api/status
 * Backend format example (stringified JSON):
 * {
 *   home: true,
 *   console: true,
 *   pricing: { enabled: true, requireAuth: false },
 *   rankings: { enabled: true, requireAuth: false },
 *   docs: true,
 *   about: false
 * }
 *
 * Default strip: Home · Chat · Studio · MCP · Connect · Model Hub · Docs · Rankings.
 * About stays in the footer only (not the header strip).
 * Console/Dashboard is a CTA in PublicHeader, not a strip text link.
 * Titles stay English i18n source keys; consumers translate them.
 */
export function useTopNavLinks(): TopNavLink[] {
  const { status } = useStatus();
  const user = useAuthStore((state) => state.auth.user);

  // Parse HeaderNavModules
  const modules = useMemo(() => {
    return parseHeaderNavModulesFromStatus(
      status as Record<string, unknown> | null,
    );
  }, [status]);

  const isAuthed = !!user;

  const links: TopNavLink[] = [];

  // Public navigation order:
  // Home · Chat · Studio · MCP · Connect · Model Hub · Docs · Rankings.
  // About is footer-only. Dashboard is a primary CTA in PublicHeader.

  if (modules?.home !== false) {
    links.push({ title: "Home", href: "/" });
  }

  if (modules.playground.enabled) {
    links.push({ title: "Chat", href: "/playground" });
  }

  if (modules.create.enabled) {
    // Studio is a full-screen workspace, so it opens in its own tab.
    links.push({ title: "Studio", href: "/studio", external: true });
  }

  // Agent integrations are product names and stay untranslated.
  links.push({ title: "MCP", href: "/mcp-server" });
  links.push({ title: "Connect", href: "/connect" });

  const pricing = modules?.pricing;
  if (pricing && typeof pricing === "object" && pricing.enabled) {
    const requiresAuth = pricing.requireAuth && !isAuthed;
    links.push({ title: "Model Hub", href: "/pricing", requiresAuth });
  }

  if (modules?.docs !== false) {
    links.push({ title: "Docs", href: "/docs/start/getting-started" });
  }

  const rankings = modules?.rankings;
  if (rankings && typeof rankings === "object" && rankings.enabled) {
    const requiresAuth = rankings.requireAuth && !isAuthed;
    links.push({ title: "Rankings", href: "/rankings", requiresAuth });
  }

  return links;
}
