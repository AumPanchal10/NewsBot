import { useCallback, useEffect, useState } from 'react';
import { Menu, Play } from 'lucide-react';
import type { User } from 'firebase/auth';
import { CategoryManager } from './components/CategoryManager';
import { DigestPreview } from './components/DigestPreview';
import { NewsArchive } from './components/NewsArchive';
import { OverviewDashboard } from './components/OverviewDashboard';
import { SettingsPage } from './components/SettingsPage';
import { SetupWizard } from './components/SetupWizard';
import { Sidebar, type NavPage } from './components/Sidebar';
import { SignInView } from './components/SignInView';
import { SourceLibrary } from './components/SourceLibrary';
import { SpotlightTour } from './components/SpotlightTour';
import {
  api,
  setApiSessionToken,
  setOnUnauthorized,
  type BootstrapResponse,
} from './lib/api';
import { syncWorkspaceSnapshotToFirestore } from './lib/firebaseSync';
import {
  getAccessToken,
  googleSignIn,
  googleSignOut,
  initGoogleAuth,
} from './lib/googleWorkspace';
import type { ServerEmailCapabilities, WorkspaceUser } from './shared/types';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'error' | 'info';
}

const PAGE_TITLES: Record<NavPage, string> = {
  today: 'Today',
  explore: 'Explore',
  saved: 'Saved',
  settings: 'Settings',
  wizard: 'Initial Setup',
};

const DEFAULT_EMAIL_CAPS: ServerEmailCapabilities = {
  sendgridConfigured: false,
  postmarkConfigured: false,
  resendConfigured: false,
  anyConfigured: false,
  fromAddress: 'briefings@ai-intelligence.local',
};

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [sessionUser, setSessionUser] = useState<WorkspaceUser | null>(null);
  const [authMeta, setAuthMeta] = useState<{
    hasRegisteredAccount: boolean;
    hasPassword: boolean;
    hasExistingSetup: boolean;
    savedProfile: { name: string; email: string } | null;
    emailCapabilities: ServerEmailCapabilities;
  }>({
    hasRegisteredAccount: false,
    hasPassword: false,
    hasExistingSetup: false,
    savedProfile: null,
    emailCapabilities: DEFAULT_EMAIL_CAPS,
  });

  const [state, setState] = useState<BootstrapResponse | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [activePage, setActivePage] = useState<NavPage>('wizard');
  const [todaySubTab, setTodaySubTab] = useState<'overview' | 'briefing'>('overview');
  const [exploreSubTab, setExploreSubTab] = useState<'articles' | 'sources' | 'categories'>('articles');
  const [holdingWizardCompleteCard, setHoldingWizardCompleteCard] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isCollecting, setIsCollecting] = useState(false);

  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(getAccessToken());
  const [authError, setAuthError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthMeta({
        hasRegisteredAccount: status.hasRegisteredAccount,
        hasPassword: status.hasPassword,
        hasExistingSetup: status.hasExistingSetup,
        savedProfile: status.savedProfile,
        emailCapabilities: status.emailCapabilities || DEFAULT_EMAIL_CAPS,
      });
      if (!status.authenticated) {
        setSessionUser(null);
      }
    } catch {
      // ignore transient network check error on mount
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    fetchAuthStatus();
    setOnUnauthorized(() => {
      setSessionUser(null);
      setState(null);
      setTourOpen(false);
      notify('Your session ended. Please sign in again.', 'info');
    });
    return () => setOnUnauthorized(null);
  }, [fetchAuthStatus, notify]);

  useEffect(() => {
    const unsub = initGoogleAuth(
      (user, token) => {
        setGoogleUser(user);
        setAccessToken(token);
      },
      () => {
        setGoogleUser(null);
        setAccessToken(null);
      }
    );
    return () => unsub();
  }, []);

  // Sync workspace snapshot to Firestore whenever authenticated Firebase Google user + workspace state update
  useEffect(() => {
    if (!state || !googleUser || !googleUser.emailVerified) return;
    syncWorkspaceSnapshotToFirestore({
      workspaceId: state.activeWorkspaceId,
      workspaceName: state.activeWorkspaceName,
      settings: state.settings,
      insights: state.weeklyInsights,
    }).catch(() => {
      // Non-blocking background cloud sync; structured context logged in helper
    });
  }, [state, googleUser]);

  const refreshState = useCallback(async (): Promise<void> => {
    const data = await api.getBootstrap();
    setState((prev) => {
      if (prev && !prev.settings.setupCompleted && data.settings.setupCompleted && activePage === 'wizard') {
        setHoldingWizardCompleteCard(true);
      }
      return data;
    });
    setSessionUser((prev) =>
      prev
        ? {
            ...prev,
            activeWorkspaceId: data.activeWorkspaceId,
            activeWorkspaceName: data.activeWorkspaceName,
            role: data.role,
            workspaces: data.workspaces,
          }
        : prev
    );
    setIsCollecting(data.isCollecting);
  }, [activePage]);

  const enterWorkspace = useCallback(async (user: WorkspaceUser, token: string) => {
    setApiSessionToken(token);
    setSessionUser(user);
    setLoadingWorkspace(true);
    try {
      const data = await api.getBootstrap();
      setState(data);
      setSessionUser({
        ...user,
        activeWorkspaceId: data.activeWorkspaceId,
        activeWorkspaceName: data.activeWorkspaceName,
        role: data.role,
        workspaces: data.workspaces,
      });
      setIsCollecting(data.isCollecting);
      setHoldingWizardCompleteCard(false);

      if (!data.settings.setupCompleted) {
        setActivePage('wizard');
        setTourOpen(false);
      } else {
        setActivePage('today');
        setTourOpen(!data.settings.walkthroughCompleted);
      }
    } finally {
      setLoadingWorkspace(false);
    }
  }, []);

  const handleRegister = async (payload: { name: string; email: string; password: string }) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await api.register(payload);
      await enterWorkspace(res.user, res.sessionToken);
      notify(`Account created. Welcome, ${res.user.name}.`, 'success');
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasswordLogin = async (payload: { email: string; password: string }) => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await api.loginWithPassword(payload);
      await enterWorkspace(res.user, res.sessionToken);
      notify(`Welcome back, ${res.user.name}.`, 'success');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      const { user, accessToken: token } = await googleSignIn();
      setGoogleUser(user);
      setAccessToken(token);
      setAuthError(null);

      if (!sessionUser) {
        const res = await api.loginWithGoogle(token);
        await enterWorkspace(res.user, res.sessionToken);
      }
      notify(`Connected Google account (${user.email}).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.';
      setAuthError(msg);
      notify(msg, 'error');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await googleSignOut();
    setGoogleUser(null);
    setAccessToken(null);
    notify('Disconnected Google Workspace.', 'info');
  };

  const handleSwitchWorkspace = async (workspaceId: string) => {
    if (!sessionUser || workspaceId === state?.activeWorkspaceId) return;
    try {
      const res = await api.switchWorkspace(workspaceId);
      await enterWorkspace(res.user, res.sessionToken);
      notify(`Switched to workspace "${res.user.activeWorkspaceName}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to switch workspace.', 'error');
    }
  };

  const handleCreateWorkspace = async (name: string) => {
    try {
      const res = await api.createWorkspace(name);
      await enterWorkspace(res.user, res.sessionToken);
      notify(`Created workspace "${res.workspace.name}". Complete quick setup to activate.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create workspace.', 'error');
    }
  };

  const handleLogout = async () => {
    setTourOpen(false);
    setMobileMenuOpen(false);
    setHoldingWizardCompleteCard(false);
    await api.logout().catch(() => undefined);
    await googleSignOut().catch(() => undefined);
    setApiSessionToken(null);
    setSessionUser(null);
    setState(null);
    setGoogleUser(null);
    setAccessToken(null);
    setAuthError(null);
    await fetchAuthStatus();
    notify('Logged out cleanly. Sign back in with your Email ID & Password anytime.', 'info');
  };

  const handleCompleteWizardToDashboard = () => {
    setHoldingWizardCompleteCard(false);
    setActivePage('today');
    if (state && !state.settings.walkthroughCompleted) {
      setTourOpen(true);
    }
  };

  const handleTourComplete = useCallback(async () => {
    setTourOpen(false);
    if (!state) return;
    try {
      const updated = await api.updateSettings({ walkthroughCompleted: true });
      setState((prev) => (prev ? { ...prev, settings: updated } : prev));
    } catch {
      // non-blocking persistence fallback
    }
  }, [state]);

  const handleNavigate = (page: NavPage) => {
    if (!state?.settings.setupCompleted && page !== 'wizard') {
      setActivePage('wizard');
      notify('Complete initial setup first to unlock the portal.', 'info');
      return;
    }
    if (page === 'wizard' && state?.settings.setupCompleted) {
      setActivePage('today');
      return;
    }
    setHoldingWizardCompleteCard(false);
    setActivePage(page);
  };

  const handleRunCollection = async () => {
    setIsCollecting(true);
    notify('Fetching active RSS, Atom, arXiv, LinkedIn, Confluence, and studio feeds…', 'info');
    try {
      const res = await api.runCollection('Manual');
      await refreshState();
      notify(
        `Collection complete: ${res.acceptedArticles.length} new articles accepted (${res.log.duplicatesRemoved} duplicates merged).`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Collection run failed.', 'error');
    } finally {
      setIsCollecting(false);
    }
  };

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB] text-sm text-[#64748B]">
        Preparing workspace…
      </div>
    );
  }

  if (!sessionUser) {
    return (
      <>
        <SignInView
          hasRegisteredAccount={authMeta.hasRegisteredAccount}
          hasPassword={authMeta.hasPassword}
          hasExistingSetup={authMeta.hasExistingSetup}
          savedProfile={authMeta.savedProfile}
          authError={authError}
          busy={authBusy}
          onRegister={handleRegister}
          onPasswordLogin={handlePasswordLogin}
          onGoogleSignIn={handleGoogleSignIn}
        />
        <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              role="status"
              className={`rounded-lg border px-4 py-3 text-xs font-medium shadow-lg ${
                t.tone === 'success'
                  ? 'border-[#21A67A]/40 bg-white text-[#182235]'
                  : t.tone === 'error'
                    ? 'border-[#DC5555]/40 bg-red-50 text-[#991B1B]'
                    : 'border-[#E5EAF2] bg-[#111827] text-white'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      </>
    );
  }

  if (loadingWorkspace || !state) {
    return (
      <div className="flex min-h-screen bg-[#F5F7FB]">
        <div className="hidden w-[256px] bg-[#111827] lg:block" />
        <div className="flex-1 p-8 space-y-6">
          <div className="h-10 w-64 animate-pulse rounded-lg bg-slate-200" />
          <div className="grid gap-4 sm:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl bg-white border border-[#E5EAF2]" />
            ))}
          </div>
          <div className="h-80 animate-pulse rounded-xl bg-white border border-[#E5EAF2]" />
        </div>
      </div>
    );
  }

  const canRenderWizard =
    !state.settings.setupCompleted || (activePage === 'wizard' && holdingWizardCompleteCard);
  const resolvedPage: NavPage = !state.settings.setupCompleted
    ? 'wizard'
    : activePage === 'wizard' && !holdingWizardCompleteCard
      ? 'today'
      : activePage;

  const canCollect = (state.role || 'admin') !== 'viewer';

  return (
    <div className="flex min-h-screen bg-[#F5F7FB] text-[#182235]">
      <Sidebar
        activePage={resolvedPage}
        onNavigate={handleNavigate}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        setupCompleted={state.settings.setupCompleted}
        automationActive={state.settings.automationActive}
        user={sessionUser}
        workspaces={state.workspaces || sessionUser.workspaces || []}
        activeWorkspaceId={state.activeWorkspaceId}
        onSwitchWorkspace={handleSwitchWorkspace}
        onCreateWorkspace={handleCreateWorkspace}
        onLogout={handleLogout}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Top Header: Breadcrumb + Single Global Collect Now Action */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-4 border-b border-[#E5EAF2] bg-white px-4 py-3 sm:px-7">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg border border-[#E5EAF2] p-2 text-[#182235] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="truncate text-xs font-medium text-[#64748B]">
              <span>{state.activeWorkspaceName || 'AI Intelligence Daily'}</span>
              <span aria-hidden="true"> / </span>
              <span className="font-semibold text-[#182235]">{PAGE_TITLES[resolvedPage]}</span>
            </div>
          </div>

          {state.settings.setupCompleted && resolvedPage !== 'wizard' && canCollect && (
            <button
              type="button"
              data-tour="collect-btn"
              onClick={handleRunCollection}
              disabled={isCollecting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#6558F5] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#5446E6] disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              {isCollecting ? 'Collecting…' : 'Collect Now'}
            </button>
          )}
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-7">
          <div className="mx-auto max-w-[1280px]">
            {resolvedPage === 'wizard' && canRenderWizard && (
              <SetupWizard
                settings={state.settings}
                sources={state.sources}
                categories={state.categories}
                archive={state.archive}
                logs={state.logs}
                weeklyInsights={state.weeklyInsights}
                googleUser={googleUser}
                accessToken={accessToken}
                authError={authError}
                onGoogleSignIn={handleGoogleSignIn}
                onRefreshState={refreshState}
                onCompleteToDashboard={handleCompleteWizardToDashboard}
                onNotify={notify}
              />
            )}

            {resolvedPage === 'today' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-1 border-b border-[#E5EAF2] pb-2">
                  <button
                    type="button"
                    onClick={() => setTodaySubTab('overview')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      todaySubTab === 'overview'
                        ? 'bg-white text-[#182235] shadow-sm border border-[#E5EAF2]'
                        : 'text-[#64748B] hover:text-[#182235]'
                    }`}
                  >
                    Overview &amp; Trends
                  </button>
                  <button
                    type="button"
                    onClick={() => setTodaySubTab('briefing')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      todaySubTab === 'briefing'
                        ? 'bg-white text-[#182235] shadow-sm border border-[#E5EAF2]'
                        : 'text-[#64748B] hover:text-[#182235]'
                    }`}
                  >
                    Daily Briefing
                  </button>
                </div>

                {todaySubTab === 'overview' ? (
                  <OverviewDashboard
                    settings={state.settings}
                    sources={state.sources}
                    archive={state.archive}
                    logs={state.logs}
                    weeklyInsights={state.weeklyInsights}
                    weeklyBriefings={state.weeklyBriefings || []}
                    trendReports={state.trendReports || []}
                    discussionPacks={state.discussionPacks || []}
                    canGenerateBriefing={(state.role || 'admin') !== 'viewer'}
                    aiUsage={state.aiUsage}
                    isCollecting={isCollecting}
                    onRunCollection={handleRunCollection}
                    onRefresh={refreshState}
                    onNotify={notify}
                  />
                ) : (
                  <DigestPreview
                    settings={state.settings}
                    emailCapabilities={state.emailCapabilities || authMeta.emailCapabilities}
                    accessToken={accessToken}
                    onRefresh={refreshState}
                    onNotify={notify}
                  />
                )}
              </div>
            )}

            {resolvedPage === 'explore' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-1 border-b border-[#E5EAF2] pb-2">
                  <button
                    type="button"
                    onClick={() => setExploreSubTab('articles')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      exploreSubTab === 'articles'
                        ? 'bg-white text-[#182235] shadow-sm border border-[#E5EAF2]'
                        : 'text-[#64748B] hover:text-[#182235]'
                    }`}
                  >
                    Articles &amp; AI Analysis ({state.archive.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExploreSubTab('sources')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      exploreSubTab === 'sources'
                        ? 'bg-white text-[#182235] shadow-sm border border-[#E5EAF2]'
                        : 'text-[#64748B] hover:text-[#182235]'
                    }`}
                  >
                    Sources ({state.sources.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExploreSubTab('categories')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      exploreSubTab === 'categories'
                        ? 'bg-white text-[#182235] shadow-sm border border-[#E5EAF2]'
                        : 'text-[#64748B] hover:text-[#182235]'
                    }`}
                  >
                    Categories &amp; Rules
                  </button>
                </div>

                {exploreSubTab === 'articles' && (
                  <NewsArchive
                    archive={state.archive}
                    weeklyInsights={state.weeklyInsights}
                    canRunAi={(state.role || 'admin') !== 'viewer'}
                    geminiConfigured={Boolean(state.geminiConfigured)}
                    aiUsage={state.aiUsage}
                    mode="archive"
                    onRefresh={refreshState}
                    onNotify={notify}
                  />
                )}

                {exploreSubTab === 'sources' && (
                  <SourceLibrary
                    sources={state.sources}
                    onRefresh={refreshState}
                    onNotify={notify}
                  />
                )}

                {exploreSubTab === 'categories' && (
                  <CategoryManager
                    categories={state.categories}
                    onRefresh={refreshState}
                    onNotify={notify}
                  />
                )}
              </div>
            )}

            {resolvedPage === 'saved' && (
              <NewsArchive
                archive={state.archive}
                weeklyInsights={state.weeklyInsights}
                watchedTopics={state.settings.watchedTopics || []}
                canRunAi={(state.role || 'admin') !== 'viewer'}
                geminiConfigured={Boolean(state.geminiConfigured)}
                aiUsage={state.aiUsage}
                mode="insights"
                discussionQuestions={state.weeklyBriefings?.[0]?.discussionQuestions || []}
                discussionPacks={state.discussionPacks || []}
                onRefresh={refreshState}
                onNotify={notify}
              />
            )}

            {resolvedPage === 'settings' && (
              <SettingsPage
                user={sessionUser}
                onUserUpdated={setSessionUser}
                settings={state.settings}
                sources={state.sources}
                categories={state.categories}
                archive={state.archive}
                logs={state.logs}
                weeklyInsights={state.weeklyInsights}
                emailCapabilities={state.emailCapabilities || authMeta.emailCapabilities}
                googleUser={googleUser}
                accessToken={accessToken}
                onGoogleSignIn={handleGoogleSignIn}
                onGoogleSignOut={handleGoogleSignOut}
                onRefresh={refreshState}
                onReplayTour={() => {
                  setActivePage('today');
                  setTodaySubTab('overview');
                  setTourOpen(true);
                }}
                onNotify={notify}
              />
            )}
          </div>
        </main>
      </div>

      {/* Interactive Spotlight Walkthrough Tour */}
      <SpotlightTour
        open={tourOpen && state.settings.setupCompleted && !holdingWizardCompleteCard}
        onComplete={handleTourComplete}
        onSetMobileMenuOpen={setMobileMenuOpen}
      />

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`rounded-lg border px-4 py-3 text-xs font-medium shadow-lg ${
              t.tone === 'success'
                ? 'border-[#21A67A]/40 bg-white text-[#182235]'
                : t.tone === 'error'
                  ? 'border-[#DC5555]/40 bg-red-50 text-[#991B1B]'
                  : 'border-[#E5EAF2] bg-[#111827] text-white'
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
