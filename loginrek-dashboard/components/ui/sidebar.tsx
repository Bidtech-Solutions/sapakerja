'use client';

import * as React from 'react';
import { PanelLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

type SidebarContextValue = {
  collapsed: boolean;
  setCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
  toggleCollapsed: () => void;
  mobileOpen: boolean;
  setMobileOpen: React.Dispatch<React.SetStateAction<boolean>>;
};

const SidebarContext = React.createContext<SidebarContextValue | null>(null);

function useSidebar() {
  const ctx = React.useContext(SidebarContext);
  if (!ctx) throw new Error('useSidebar must be used within SidebarProvider');
  return ctx;
}

function SidebarProvider({
  defaultCollapsed = false,
  className,
  children,
}: {
  defaultCollapsed?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = React.useState(defaultCollapsed);
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const toggleCollapsed = React.useCallback(() => {
    setCollapsed((prev) => !prev);
  }, []);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleCollapsed();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleCollapsed]);

  return (
    <SidebarContext.Provider
      value={{ collapsed, setCollapsed, toggleCollapsed, mobileOpen, setMobileOpen }}
    >
      <div
        data-slot="sidebar-wrapper"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={cn('flex h-screen max-h-screen w-full overflow-hidden bg-background', className)}
      >
        {children}
      </div>
    </SidebarContext.Provider>
  );
}

function Sidebar({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const { collapsed, mobileOpen, setMobileOpen } = useSidebar();

  return (
    <>
      {/* Desktop Collapsible Rail Sidebar */}
      <aside
        data-slot="sidebar"
        data-state={collapsed ? 'collapsed' : 'expanded'}
        className={cn(
          'hidden lg:flex h-screen shrink-0 flex-col border-r border-sidebar-border text-sidebar-foreground dash-sidebar-surface transition-[width] duration-200 ease-out select-none',
          collapsed ? 'w-[76px]' : 'w-[258px]',
          className,
        )}
      >
        {children}
      </aside>

      {/* Mobile / Tablet Sheet Drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="w-[276px] p-0 border-sidebar-border text-sidebar-foreground dash-sidebar-surface [&>button]:text-[#E2EFF1] [&>button]:hover:bg-white/10 [&>button]:hover:text-white"
        >
          <SheetTitle className="sr-only">Menu Navigasi SapaKerja</SheetTitle>
          <div className="flex h-full flex-col">{children}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-inset"
      className={cn(
        'flex flex-1 min-w-0 flex-col h-screen overflow-y-auto overflow-x-hidden dash-canvas-bg scroll-pt-20',
        className,
      )}
      {...props}
    />
  );
}

function SidebarTrigger({
  className,
  onClick,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { toggleCollapsed, setMobileOpen } = useSidebar();
  return (
    <Button
      type="button"
      variant="ghost"
      size="iconSm"
      className={cn('text-muted-foreground hover:text-foreground', className)}
      aria-label="Toggle navigasi sidebar"
      onClick={(e) => {
        onClick?.(e);
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
          setMobileOpen(true);
        } else {
          toggleCollapsed();
        }
      }}
      {...props}
    >
      <PanelLeft className="size-4" />
    </Button>
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-header"
      className={cn('flex flex-col gap-2.5 p-3 border-b border-sidebar-border', className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-content"
      className={cn('flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-3 flex flex-col gap-4', className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-footer"
      className={cn('mt-auto p-2.5 border-t border-sidebar-border flex flex-col gap-1.5', className)}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="sidebar-group" className={cn('flex flex-col gap-1', className)} {...props} />;
}

function SidebarGroupLabel({ className, ...props }: React.ComponentProps<'div'>) {
  const { collapsed } = useSidebar();
  if (collapsed) return <div className="my-1 mx-2 h-px bg-white/12 hidden lg:block" aria-hidden="true" />;
  return (
    <div
      data-slot="sidebar-group-label"
      className={cn(
        'px-2.5 pb-1 text-[10px] font-bold uppercase tracking-[0.09em] text-[#8EC8C4]',
        className,
      )}
      {...props}
    />
  );
}

function SidebarMenu({ className, ...props }: React.ComponentProps<'ul'>) {
  return <ul data-slot="sidebar-menu" className={cn('flex flex-col gap-0.5', className)} {...props} />;
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<'li'>) {
  return <li data-slot="sidebar-menu-item" className={cn('relative', className)} {...props} />;
}

function SidebarMenuButton({
  isActive = false,
  tooltip,
  className,
  children,
  ...props
}: React.ComponentProps<'button'> & {
  isActive?: boolean;
  tooltip?: string;
}) {
  const { collapsed } = useSidebar();

  const btn = (
    <button
      type="button"
      data-slot="sidebar-menu-button"
      data-active={isActive ? 'true' : 'false'}
      className={cn(
        'relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-semibold transition-all duration-150 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        isActive
          ? 'bg-[#0E5860] text-white shadow-[inset_0_0_0_1px_rgba(45,212,191,0.45)] before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[3px] before:rounded-r before:bg-[#2DD4BF]'
          : 'text-[#E2EFF1] hover:bg-white/10 hover:text-white',
        collapsed && 'lg:justify-center lg:px-0',
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );

  if (collapsed && tooltip) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{btn}</TooltipTrigger>
        <TooltipContent side="right">{tooltip}</TooltipContent>
      </Tooltip>
    );
  }

  return btn;
}

export {
  SidebarProvider,
  Sidebar,
  SidebarInset,
  SidebarTrigger,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
};
