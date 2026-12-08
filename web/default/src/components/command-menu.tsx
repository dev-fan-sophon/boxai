import { useNavigate } from "@tanstack/react-router";
import React from "react";
import { useTranslation } from "react-i18next";

import {
  ArrowRight,
  ChevronRight,
  Laptop,
  Moon,
  Sun,
  UserCog,
} from "@/components/icons";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { useSearch } from "@/context/search-context";
import { useTheme } from "@/context/theme-provider";
import { useSidebarData } from "@/hooks/use-sidebar-data";
import { ROLE } from "@/lib/roles";
import { useAuthStore } from "@/stores/auth-store";

import { SYSTEM_SETTINGS_VIEW } from "./layout/config/system-settings.config";
import { ScrollArea } from "./ui/scroll-area";

type AppNavigate = ReturnType<typeof useNavigate>;

type ProductCommand = {
  titleKey: string;
  path: string;
  keywords: string;
  go: (navigate: AppNavigate) => unknown;
};

const PRODUCT_COMMANDS: readonly ProductCommand[] = [
  {
    titleKey: "Chat",
    path: "/playground",
    keywords: "playground chat",
    go: (navigate) => navigate({ to: "/playground" }),
  },
  {
    titleKey: "Studio",
    path: "/studio",
    keywords: "studio image video create",
    go: () => window.open("/studio", "_blank", "noopener"),
  },
  {
    titleKey: "Model Hub",
    path: "/pricing",
    keywords: "models pricing catalog",
    go: (navigate) => navigate({ to: "/pricing" }),
  },
  {
    titleKey: "Docs",
    path: "/docs/start/getting-started",
    keywords: "docs documentation api guide",
    go: (navigate) =>
      navigate({
        to: "/docs/$",
        params: { _splat: "start/getting-started" },
      }),
  },
  {
    titleKey: "BoxAI Connect",
    path: "/apps/connect",
    keywords: "apps connect local gateway cli",
    go: (navigate) =>
      navigate({ to: "/apps/$app", params: { app: "connect" } }),
  },
  {
    titleKey: "BoxAI Desktop",
    path: "/apps/desktop",
    keywords: "apps desktop electron client",
    go: (navigate) =>
      navigate({ to: "/apps/$app", params: { app: "desktop" } }),
  },
  {
    titleKey: "BoxAI MCP",
    path: "/apps/mcp",
    keywords: "apps mcp server model context protocol",
    go: (navigate) => navigate({ to: "/apps/$app", params: { app: "mcp" } }),
  },
];

export function CommandMenu() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setTheme } = useTheme();
  const { open, setOpen } = useSearch();
  const sidebarData = useSidebarData();
  const userRole = useAuthStore((s) => s.auth.user?.role ?? ROLE.GUEST);
  const isAdmin = userRole >= ROLE.ADMIN;
  const isRoot = userRole >= ROLE.SUPER_ADMIN;

  const rootGroups = sidebarData.navGroups
    .filter((group) => (group.id === "admin" ? isAdmin : true))
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.requiredRole === undefined || userRole >= item.requiredRole,
      ),
    }))
    .filter((group) => group.items.length > 0);

  const navGroups = isRoot
    ? [...rootGroups, ...SYSTEM_SETTINGS_VIEW.getNavGroups(t)]
    : rootGroups;

  const runCommand = React.useCallback(
    (command: () => unknown) => {
      setOpen(false);
      command();
    },
    [setOpen],
  );

  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <Command>
        <CommandInput placeholder={t("Type a command or search...")} />
        <CommandList>
          <ScrollArea className="h-72 pe-1">
            <CommandEmpty>{t("No results found.")}</CommandEmpty>
            {navGroups.map((group) => (
              <CommandGroup key={group.id || group.title} heading={group.title}>
                {group.items.map((navItem) => {
                  if (navItem.url) {
                    return (
                      <CommandItem
                        key={String(navItem.url)}
                        value={`${group.title} ${navItem.title} ${String(navItem.url)}`}
                        onSelect={() => {
                          runCommand(() => navigate({ to: navItem.url }));
                        }}
                      >
                        <div className="flex size-4 items-center justify-center">
                          <ArrowRight className="text-muted-foreground size-2" />
                        </div>
                        {navItem.title}
                      </CommandItem>
                    );
                  }

                  return navItem.items?.map((subItem) => (
                    <CommandItem
                      key={`${navItem.title}-${String(subItem.url)}`}
                      value={`${group.title} ${navItem.title} ${subItem.title} ${String(subItem.url)}`}
                      onSelect={() => {
                        runCommand(() => navigate({ to: subItem.url }));
                      }}
                    >
                      <div className="flex size-4 items-center justify-center">
                        <ArrowRight className="text-muted-foreground size-2" />
                      </div>
                      {navItem.title} <ChevronRight /> {subItem.title}
                    </CommandItem>
                  ));
                })}
              </CommandGroup>
            ))}
            <CommandSeparator />
            <CommandGroup heading={t("Product")}>
              {PRODUCT_COMMANDS.map((item) => {
                const title = t(item.titleKey);
                return (
                  <CommandItem
                    key={item.path}
                    value={`${title} ${item.titleKey} ${item.path} ${item.keywords}`}
                    onSelect={() => runCommand(() => item.go(navigate))}
                  >
                    <div className="flex size-4 items-center justify-center">
                      <ArrowRight className="text-muted-foreground size-2" />
                    </div>
                    {title}
                  </CommandItem>
                );
              })}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading={t("Personal")}>
              <CommandItem
                value={`${t("Profile")} profile /profile`}
                onSelect={() => runCommand(() => navigate({ to: "/profile" }))}
              >
                <UserCog />
                <span>{t("Profile")}</span>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading={t("Theme")}>
              <CommandItem
                value={`${t("Light")} light theme`}
                onSelect={() => runCommand(() => setTheme("light"))}
              >
                <Sun /> <span>{t("Light")}</span>
              </CommandItem>
              <CommandItem
                value={`${t("Dark")} dark theme`}
                onSelect={() => runCommand(() => setTheme("dark"))}
              >
                <Moon className="scale-90" />
                <span>{t("Dark")}</span>
              </CommandItem>
              <CommandItem
                value={`${t("System")} system theme`}
                onSelect={() => runCommand(() => setTheme("system"))}
              >
                <Laptop />
                <span>{t("System")}</span>
              </CommandItem>
            </CommandGroup>
          </ScrollArea>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
