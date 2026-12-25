import type React from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Store,
  BookOpen,
  LogOut,
  CreditCard,
  Bell,
  Download,
  Smartphone,
  UserRound,
  SearchCheck,
  BarChart3,
  HeartHandshake,
  Users,
} from "lucide-react";

import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { MobileTabBar } from "@/components/mobile-tab-bar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * Merchant dashboard chrome (sidebar + top bar + mobile tab bar).
 * Used by the /_authenticated layout and by signed-in public pages
 * such as /docs so navigation stays available.
 */
export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen bg-background">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-border/60 bg-sidebar p-4 md:flex">
        <Link to="/" className="flex items-center gap-2 px-2 py-2 font-semibold tracking-tight">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-primary glow" />
          <span className="text-sm">Nectar<span className="text-primary">-PAY</span></span>
        </Link>

        <nav className="mt-6 flex flex-col gap-1">
          <NavItem to="/dashboard" icon={<LayoutDashboard className="h-4 w-4" />}>
            Overview
          </NavItem>
          <NavItem to="/stores" icon={<Store className="h-4 w-4" />}>
            Stores
          </NavItem>
          <NavItem to="/terminals" icon={<Smartphone className="h-4 w-4" />}>
            Terminals
          </NavItem>
          <NavItem to="/billing" icon={<CreditCard className="h-4 w-4" />}>
            Billing
          </NavItem>

          <NavItem to="/reports" icon={<BarChart3 className="h-4 w-4" />}>
            Reports
          </NavItem>
          <NavItem to="/give" icon={<HeartHandshake className="h-4 w-4" />}>
            Give
          </NavItem>
          <NavItem to="/customers" icon={<Users className="h-4 w-4" />}>
            Customers
          </NavItem>
          <NavItem to="/notifications" icon={<Bell className="h-4 w-4" />}>
            Notifications
          </NavItem>
          <NavItem to="/exports" icon={<Download className="h-4 w-4" />}>
            Exports
          </NavItem>
          <NavItem to="/verify" icon={<SearchCheck className="h-4 w-4" />}>
            Verify payment
          </NavItem>
          <NavItem to="/docs" icon={<BookOpen className="h-4 w-4" />}>
            Docs
          </NavItem>
          <NavItem to="/account" icon={<UserRound className="h-4 w-4" />}>
            Account
          </NavItem>

        </nav>

        <div className="mt-auto border-t border-border/60 pt-4">
          <div className="px-2 text-xs text-muted-foreground">Signed in as</div>
          <div className="truncate px-2 text-sm">{user?.email}</div>
          <div className="mt-2 flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 justify-start"
              onClick={async () => {
                await signOut();
                navigate({ to: "/" });
              }}
            >
              <LogOut className="mr-2 h-4 w-4" /> Sign out
            </Button>
            <ThemeToggle />
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-x-hidden">
        <div className="sticky top-0 z-30 flex h-12 items-center justify-end gap-2 border-b border-border/60 bg-background/80 px-4 backdrop-blur">
          <div className="md:hidden">
            <ThemeToggle />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-2">
                <UserRound className="h-4 w-4" />
                <span className="max-w-[160px] truncate text-xs">{user?.email}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="truncate text-xs text-muted-foreground">
                {user?.email}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/dashboard" className="flex items-center gap-2">
                  <LayoutDashboard className="h-4 w-4" /> Dashboard
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={async (e) => {
                  e.preventDefault();
                  await signOut();
                  navigate({ to: "/" });
                }}
                className="flex items-center gap-2"
              >
                <LogOut className="h-4 w-4" /> Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="pb-[calc(64px+env(safe-area-inset-bottom))] md:pb-0">{children}</div>
        <MobileTabBar
          items={[
            { to: "/dashboard", label: "Overview", icon: <LayoutDashboard className="h-5 w-5" /> },
            { to: "/stores", label: "Stores", icon: <Store className="h-5 w-5" /> },
            { to: "/terminals", label: "Terminals", icon: <Smartphone className="h-5 w-5" /> },
            { to: "/billing", label: "Billing", icon: <CreditCard className="h-5 w-5" /> },
          ]}
          more={[
            { to: "/reports", label: "Reports", icon: <BarChart3 className="h-4 w-4" /> },
            { to: "/give", label: "Give", icon: <HeartHandshake className="h-4 w-4" /> },
            { to: "/customers", label: "Customers", icon: <Users className="h-4 w-4" /> },
            { to: "/notifications", label: "Notifications", icon: <Bell className="h-4 w-4" /> },
            { to: "/exports", label: "Exports", icon: <Download className="h-4 w-4" /> },
            { to: "/verify", label: "Verify payment", icon: <SearchCheck className="h-4 w-4" /> },
            { to: "/docs", label: "Docs", icon: <BookOpen className="h-4 w-4" /> },
          ]}
        />
      </main>
    </div>
  );
}

function NavItem({
  to,
  icon,
  children,
}: {
  to: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className="flex items-center gap-2 rounded-md px-2 py-2 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground"
      activeProps={{ className: "bg-sidebar-accent text-sidebar-foreground" }}
    >
      {icon} {children}
    </Link>
  );
}
