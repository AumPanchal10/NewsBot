import React, { useState } from 'react';
import {
  Bookmark,
  Building2,
  Compass,
  Lock,
  LogOut,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import type { WorkspaceSummary, WorkspaceUser } from '../shared/types';

export type NavPage =
  | 'today'
  | 'explore'
  | 'saved'
  | 'settings'
  | 'wizard';

interface SidebarProps {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  setupCompleted: boolean;
  automationActive: boolean;
  user: WorkspaceUser;
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  onSwitchWorkspace: (workspaceId: string) => Promise<void>;
  onCreateWorkspace: (name: string) => Promise<void>;
  onLogout: () => void;
}

const PORTAL_ITEMS: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'today', label: 'Today', icon: Sun },
  { id: 'explore', label: 'Explore', icon: Search },
  { id: 'saved', label: 'Saved', icon: Bookmark },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const WIZARD_ITEM: { id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> } = {
  id: 'wizard',
  label: 'Setup Wizard',
  icon: Compass,
};

export const Sidebar: React.FC<SidebarProps> = ({
  activePage,
  onNavigate,
  mobileOpen,
  onCloseMobile,
  setupCompleted,
  automationActive,
  user,
  workspaces,
  activeWorkspaceId,
  onSwitchWorkspace,
  onCreateWorkspace,
  onLogout,
}) => {
  const [creatingWs, setCreatingWs] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [wsBusy, setWsBusy] = useState(false);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newWsName.trim();
    if (clean.length < 2) return;
    setWsBusy(true);
    try {
      await onCreateWorkspace(clean);
      setNewWsName('');
      setCreatingWs(false);
      onCloseMobile();
    } finally {
      setWsBusy(false);
    }
  };

  const navContent = (
    <div className="flex h-full flex-col bg-[var(--bg-sidebar)] text-slate-200">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-6 py-6">
        <div className="min-w-0">
          <div className="font-display text-[17px] font-bold tracking-tight text-white whitespace-nowrap">
            AI Intelligence Daily
          </div>
          <div className="mt-1 text-[12px] text-slate-400">
            Media &amp; Entertainment Intelligence
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-[#6558F5] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Workspace Switcher */}
      <div className="border-b border-slate-800/80 px-5 py-4 space-y-2.5">
        <div className="flex items-center justify-between text-[12px] font-medium text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Building2 className="h-3.5 w-3.5 text-[#21B8D5]" />
            Workspace
          </span>
          {setupCompleted && (
            <button
              type="button"
              onClick={() => setCreatingWs((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#21B8D5] transition-colors hover:text-white whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#6558F5]"
            >
              <Plus className="h-3.5 w-3.5" />
              New
            </button>
          )}
        </div>

        {workspaces.length > 0 ? (
          <select
            aria-label="Switch active workspace"
            value={activeWorkspaceId}
            disabled={wsBusy || !setupCompleted}
            onChange={(e) => {
              onSwitchWorkspace(e.target.value);
              onCloseMobile();
            }}
            className="h-9 w-full rounded-lg border border-slate-700/80 bg-[var(--bg-sidebar-deep)] px-3 text-[12.5px] font-medium text-white transition-colors focus:border-[#6558F5] focus:outline-none disabled:opacity-60"
          >
            {workspaces.map((ws) => (
              <option key={ws.workspaceId} value={ws.workspaceId}>
                {ws.name} ({ws.role})
              </option>
            ))}
          </select>
        ) : (
          <div className="truncate text-[13px] font-medium text-white">
            {user.activeWorkspaceName || 'Primary Workspace'}
          </div>
        )}

        {creatingWs && setupCompleted && (
          <form onSubmit={handleCreateSubmit} className="flex gap-1.5 pt-1">
            <input
              type="text"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="Team workspace name"
              disabled={wsBusy}
              className="h-8.5 min-w-0 flex-1 rounded-lg border border-slate-700 bg-[var(--bg-sidebar-deep)] px-2.5 text-[12.5px] text-white placeholder:text-slate-500 focus:border-[#6558F5] focus:outline-none"
            />
            <button
              type="submit"
              disabled={wsBusy || newWsName.trim().length < 2}
              className="h-8.5 rounded-lg bg-[var(--accent-primary)] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
            >
              Add
            </button>
          </form>
        )}
      </div>

      <nav
        data-tour="sidebar-nav"
        className="flex-1 space-y-1.5 overflow-y-auto px-4 py-5"
        aria-label="Primary Navigation"
      >
        {!setupCompleted && (
          <>
            <button
              type="button"
              data-tour="nav-wizard"
              onClick={() => {
                onNavigate('wizard');
                onCloseMobile();
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#6558F5] ${
                activePage === 'wizard'
                  ? 'bg-[var(--bg-sidebar-deep)] text-white'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <WIZARD_ITEM.icon className="h-4.5 w-4.5 shrink-0 text-[#21B8D5]" />
              <span className="truncate">{WIZARD_ITEM.label}</span>
            </button>

            <div className="my-3 border-t border-slate-800/80 pt-3 px-3.5">
              <div className="text-[12px] font-medium text-slate-400">
                Complete setup to unlock portal
              </div>
            </div>
          </>
        )}

        {PORTAL_ITEMS.map((item) => {
          const Icon = item.icon;
          const isLocked = !setupCompleted;
          const isActive = !isLocked && activePage === item.id;

          if (isLocked) {
            return (
              <button
                key={item.id}
                type="button"
                disabled
                aria-disabled="true"
                title="Complete initial setup to unlock"
                data-tour={`nav-${item.id}`}
                className="flex w-full cursor-not-allowed items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-sm font-medium text-slate-500 opacity-65 whitespace-nowrap"
              >
                <Icon className="h-4.5 w-4.5 shrink-0 text-slate-500" />
                <span className="flex-1 truncate">{item.label}</span>
                <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              </button>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              data-tour={`nav-${item.id}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => {
                onNavigate(item.id);
                onCloseMobile();
              }}
              className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-[14px] font-medium transition-colors duration-150 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#6558F5] ${
                isActive
                  ? 'bg-[var(--bg-sidebar-deep)] text-white shadow-inner'
                  : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <Icon className={`h-4.5 w-4.5 shrink-0 ${isActive ? 'text-[#21B8D5]' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-800/80 bg-[var(--bg-sidebar-deep)] px-5 py-4 text-[12px] text-slate-400 space-y-3">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold text-white">
            {user.name}
            {user.role ? (
              <span className="font-normal text-slate-400"> · {user.role}</span>
            ) : null}
          </div>
          <div className="truncate text-[12px] text-slate-400">{user.email}</div>
        </div>

        <div className="space-y-1.5 border-t border-slate-800/80 pt-2.5">
          {!setupCompleted && (
            <div className="flex items-center justify-between">
              <span>Setup</span>
              <span className="font-medium text-[#F2AD46]">Pending</span>
            </div>
          )}
          <div className="flex items-center justify-between">
            <span>Daily Trigger</span>
            <span className={automationActive ? 'font-medium text-[#21A67A]' : 'font-medium text-slate-400'}>
              {automationActive ? 'Active' : 'Paused'}
            </span>
          </div>
        </div>

        <button
          type="button"
          data-tour="logout-btn"
          onClick={() => {
            onCloseMobile();
            onLogout();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          Log Out
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden w-[256px] shrink-0 lg:block">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/60" onClick={onCloseMobile} />
          <aside className="relative z-50 w-[264px] max-w-[85vw]">{navContent}</aside>
        </div>
      )}
    </>
  );
};
