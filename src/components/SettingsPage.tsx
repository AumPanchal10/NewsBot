import React, { useEffect, useState } from 'react';
import {
  Check,
  Compass,
  Copy,
  ExternalLink,
  KeyRound,
  Mail,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Save,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { api, setApiSessionToken } from '../lib/api';
import {
  createOrSyncIntelligenceSpreadsheet,
  sendHtmlEmailViaGmail,
} from '../lib/googleWorkspace';
import { ConfirmDialog } from './ConfirmDialog';
import { ExecutionLogs } from './ExecutionLogs';
import { GoogleSignInButton } from './GoogleSignInButton';
import type {
  AppSettings,
  ArticleRecord,
  CategoryRuleConfig,
  EmailDeliveryProvider,
  ExecutionLog,
  NoNewsBehavior,
  PrimaryCategory,
  RegionCode,
  ServerEmailCapabilities,
  SourceRecord,
  WeeklyInsightRecord,
  WorkspaceMemberView,
  WorkspaceRole,
  WorkspaceUser,
} from '../shared/types';

interface SettingsPageProps {
  user: WorkspaceUser;
  onUserUpdated: (user: WorkspaceUser) => void;
  settings: AppSettings;
  sources: SourceRecord[];
  categories: CategoryRuleConfig[];
  archive: ArticleRecord[];
  logs: ExecutionLog[];
  weeklyInsights: WeeklyInsightRecord[];
  emailCapabilities: ServerEmailCapabilities;
  googleUser: User | null;
  accessToken: string | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onRefresh: () => Promise<void>;
  onReplayTour?: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const REGIONS: Array<{ code: RegionCode; label: string }> = [
  { code: 'WORLDWIDE', label: 'Worldwide (English)' },
  { code: 'US', label: 'United States' },
  { code: 'UK', label: 'United Kingdom' },
  { code: 'IN', label: 'India' },
  { code: 'CA', label: 'Canada' },
  { code: 'AU', label: 'Australia' },
];

const TIMEZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Los_Angeles',
  'America/Chicago',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'UTC',
];

const BRIEFING_TOPICS: Array<{ id: string; label: string; category: PrimaryCategory }> = [
  { id: 'labs', label: 'AI Companies & Labs', category: 'AI Companies & Labs' },
  { id: 'research', label: 'AI Research & Academia', category: 'AI Research & Academia' },
  { id: 'global', label: 'Business & Technology News', category: 'Global AI & Technology News' },
  { id: 'media', label: 'Media & Entertainment AI', category: 'Media & Entertainment AI' },
  { id: 'studios', label: 'Streaming, OTT & Major Studios', category: 'Major Studios & Entertainment Giants' },
  { id: 'tools', label: 'AI Products & Developer Tools', category: 'AI Products & Developer Tools' },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  user,
  onUserUpdated,
  settings,
  sources,
  categories,
  archive,
  logs,
  weeklyInsights,
  emailCapabilities,
  googleUser,
  accessToken,
  onGoogleSignIn,
  onGoogleSignOut,
  onRefresh,
  onReplayTour,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'briefing' | 'integrations' | 'advanced'>('briefing');
  const isAdmin = (user.role || 'admin') === 'admin';

  const [workspaceName, setWorkspaceName] = useState(
    settings.workspaceName || user.activeWorkspaceName || 'Primary Intelligence Workspace'
  );
  const [recipientEmail, setRecipientEmail] = useState(settings.recipientEmail);
  const [enabledCategories, setEnabledCategories] = useState<PrimaryCategory[]>(
    settings.enabledCategories || []
  );
  const [deliveryProvider, setDeliveryProvider] = useState<EmailDeliveryProvider>(
    settings.emailDeliveryProvider || 'auto'
  );
  const [timezone, setTimezone] = useState(settings.timezone);
  const [deliveryHour, setDeliveryHour] = useState(settings.deliveryHour);
  const [lookbackHours, setLookbackHours] = useState(settings.lookbackHours);
  const [maxArticles, setMaxArticles] = useState(settings.maxArticlesInDigest);
  const [regions, setRegions] = useState<RegionCode[]>(settings.regions);
  const [noNewsBehavior, setNoNewsBehavior] = useState<NoNewsBehavior>(settings.noNewsBehavior);
  const [retentionDays, setRetentionDays] = useState(settings.archiveRetentionDays);
  const [saving, setSaving] = useState(false);

  // Account & Password management
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  // Team & Roles state
  const [members, setMembers] = useState<WorkspaceMemberView[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('editor');
  const [teamBusy, setTeamBusy] = useState(false);
  const [issuedResetInfo, setIssuedResetInfo] = useState<{
    email: string;
    resetToken: string;
    expiresInMinutes: number;
  } | null>(null);

  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    description: string;
    details: string[];
    onConfirm: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    setWorkspaceName(settings.workspaceName || user.activeWorkspaceName || 'Primary Intelligence Workspace');
    setRecipientEmail(settings.recipientEmail);
    setEnabledCategories(settings.enabledCategories || []);
    setDeliveryProvider(settings.emailDeliveryProvider || 'auto');
    setTimezone(settings.timezone);
    setDeliveryHour(settings.deliveryHour);
    setLookbackHours(settings.lookbackHours);
    setMaxArticles(settings.maxArticlesInDigest);
    setRegions(settings.regions);
    setNoNewsBehavior(settings.noNewsBehavior);
    setRetentionDays(settings.archiveRetentionDays);
  }, [settings, user.activeWorkspaceName]);

  const loadMembers = async () => {
    setLoadingMembers(true);
    try {
      const res = await api.listWorkspaceMembers();
      setMembers(res.members);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load workspace members.', 'error');
    } finally {
      setLoadingMembers(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'advanced') {
      loadMembers();
    }
  }, [activeTab, user.activeWorkspaceId]);

  const timezoneList = TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES];

  const toggleCategory = (cat: PrimaryCategory) => {
    setEnabledCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]
    );
  };

  const toggleRegion = (code: RegionCode) => {
    setRegions((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((r) => r !== code)
          : prev
        : [...prev, code]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      onNotify('Only workspace Admins can save workspace settings.', 'error');
      return;
    }
    if (enabledCategories.length === 0) {
      onNotify('Keep at least one briefing topic enabled.', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.updateSettings({
        workspaceName: workspaceName.trim(),
        recipientEmail: recipientEmail.trim(),
        enabledCategories,
        emailDeliveryProvider: deliveryProvider,
        timezone,
        deliveryHour,
        lookbackHours,
        maxArticlesInDigest: maxArticles,
        regions,
        noNewsBehavior,
        archiveRetentionDays: retentionDays,
      });
      await onRefresh();
      onNotify('Settings saved successfully.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAutomation = async () => {
    if (!isAdmin) {
      onNotify('Only workspace Admins can toggle daily automation.', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.updateSettings({ automationActive: !settings.automationActive });
      await onRefresh();
      onNotify(
        !settings.automationActive ? 'Daily briefing resumed.' : 'Daily briefing paused.',
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update schedule.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (user.hasPassword && !currentPassword) {
      onNotify('Enter your current password.', 'error');
      return;
    }
    if (newPassword.length < 8) {
      onNotify('New password must be at least 8 characters.', 'error');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      onNotify('New password and confirmation do not match.', 'error');
      return;
    }

    setSavingPassword(true);
    try {
      const res = await api.updatePassword({
        currentPassword: user.hasPassword ? currentPassword : undefined,
        newPassword,
      });
      setApiSessionToken(res.sessionToken);
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      onNotify(
        user.hasPassword
          ? 'Password updated successfully.'
          : 'Password created. You can now sign in with Email ID & Password.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update password.', 'error');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleSyncSheet = () => {
    if (!accessToken) {
      onNotify('Connect Google Workspace first to sync your spreadsheet.', 'error');
      return;
    }
    setConfirmModal({
      title: settings.spreadsheetId ? 'Sync Intelligence Spreadsheet?' : 'Create Intelligence Spreadsheet?',
      description: settings.spreadsheetId
        ? 'Updates your linked Google Sheet with the latest archive, sources, settings, and logs.'
        : 'Creates a new "AI Intelligence Database" spreadsheet in your Google Drive.',
      details: [
        `Active sources: ${sources.length} · Archived articles: ${archive.length}`,
        `Weekly insights bookmarked: ${weeklyInsights.length}`,
      ],
      onConfirm: async () => {
        setSaving(true);
        try {
          const result = await createOrSyncIntelligenceSpreadsheet({
            accessToken,
            existingSpreadsheetId: settings.spreadsheetId,
            settings,
            sources,
            categories,
            archive,
            logs,
            weeklyInsights,
          });
          await api.updateSettings({
            spreadsheetId: result.spreadsheetId,
            spreadsheetUrl: result.spreadsheetUrl,
          });
          await onRefresh();
          onNotify(`Google Sheet synced (${result.rowsWritten} rows).`, 'success');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Google Sheets sync failed.', 'error');
        } finally {
          setSaving(false);
          setConfirmModal(null);
        }
      },
    });
  };

  const handleSendTestEmail = async () => {
    const clean = recipientEmail.trim();
    if (!clean) {
      onNotify('Enter a recipient email address first.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (emailCapabilities.anyConfigured && deliveryProvider !== 'gmail') {
        const res = await api.sendDigestViaServer({ isTest: true, toEmail: clean });
        onNotify(`Test email sent via ${res.provider} to ${clean}.`, 'success');
      } else if (accessToken) {
        await sendHtmlEmailViaGmail({
          accessToken,
          toEmail: clean,
          subject: 'AI Intelligence Daily — Delivery Test',
          textBody: `Gmail delivery verified for ${clean} (${timezone} at ${String(deliveryHour).padStart(2, '0')}:00).`,
          htmlBody: `<div style="font-family:Arial,sans-serif;padding:24px;"><h2 style="margin:0 0 8px;">AI Intelligence Daily</h2><p style="color:#475569;">Gmail delivery verified for <strong>${clean}</strong> (${timezone} at ${String(deliveryHour).padStart(2, '0')}:00).</p></div>`,
        });
        onNotify(`Test email sent via Gmail to ${clean}.`, 'success');
      } else {
        onNotify('Connect Google Workspace or configure a server email provider first.', 'error');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to send test email.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeamBusy(true);
    try {
      const res = await api.inviteMember({
        name: inviteName.trim() || undefined,
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setMembers(res.members);
      setInviteName('');
      setInviteEmail('');
      onNotify('Workspace member invited.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to invite member.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleChangeRole = async (memberKey: string, role: WorkspaceRole) => {
    setTeamBusy(true);
    try {
      const res = await api.updateMemberRole(memberKey, role);
      setMembers(res.members);
      onNotify('Member role updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update role.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleRemoveMember = async (memberKey: string) => {
    setTeamBusy(true);
    try {
      const res = await api.removeMember(memberKey);
      setMembers(res.members);
      onNotify('Member removed from workspace.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove member.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleIssueResetToken = async (memberKey: string) => {
    setTeamBusy(true);
    try {
      const res = await api.createMemberResetLink(memberKey);
      setIssuedResetInfo(res);
      onNotify(`Issued temporary reset code for ${res.email}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to issue reset code.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const copyResetToken = () => {
    if (!issuedResetInfo) return;
    navigator.clipboard?.writeText(issuedResetInfo.resetToken).catch(() => undefined);
    onNotify('Reset code copied to clipboard.', 'info');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#182235]">Settings</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Manage your daily briefing, optional integrations, and advanced workspace controls.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {[
            { id: 'briefing' as const, label: 'My Briefing' },
            { id: 'integrations' as const, label: 'Integrations' },
            { id: 'advanced' as const, label: 'Advanced' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === tab.id
                  ? 'bg-white text-[#182235] shadow-sm'
                  : 'text-[#64748B] hover:text-[#182235]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* GROUP 1: MY BRIEFING */}
      {activeTab === 'briefing' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSave}
            className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF2] pb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#182235]">
                  Daily Briefing Preferences
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Choose what topics appear, where the digest goes, and when it arrives.
                </p>
              </div>
              {isAdmin && (
                <button
                  type="button"
                  onClick={handleToggleAutomation}
                  disabled={saving}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    settings.automationActive
                      ? 'border-[#E5EAF2] text-[#334155] hover:bg-slate-50'
                      : 'border-[#6558F5] bg-[#F5F4FF] text-[#6558F5]'
                  }`}
                >
                  {settings.automationActive ? (
                    <>
                      <PauseCircle className="h-3.5 w-3.5" />
                      Pause Daily Briefing
                    </>
                  ) : (
                    <>
                      <PlayCircle className="h-3.5 w-3.5" />
                      Resume Daily Briefing
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-[#182235]">Workspace Name</label>
                <input
                  type="text"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  disabled={!isAdmin}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none disabled:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182235]">Recipient Email</label>
                <input
                  type="email"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  disabled={!isAdmin}
                  placeholder="you@company.com"
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none disabled:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182235]">Daily Delivery Time</label>
                <select
                  value={deliveryHour}
                  onChange={(e) => setDeliveryHour(Number(e.target.value))}
                  disabled={!isAdmin}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm text-[#182235] disabled:bg-slate-50"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182235]">Timezone</label>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  disabled={!isAdmin}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm text-[#182235] disabled:bg-slate-50"
                >
                  {timezoneList.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#182235]">Interests &amp; Briefing Topics</div>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                {BRIEFING_TOPICS.map((topic) => {
                  const active = enabledCategories.includes(topic.category);
                  return (
                    <button
                      key={topic.id}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => toggleCategory(topic.category)}
                      className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors disabled:opacity-60 ${
                        active
                          ? 'border-[#6558F5] bg-[#F5F4FF] text-[#182235]'
                          : 'border-[#E5EAF2] bg-white text-[#64748B] hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          active
                            ? 'border-[#6558F5] bg-[#6558F5] text-white'
                            : 'border-[#CBD5E1] bg-white'
                        }`}
                      >
                        {active && <Check className="h-3 w-3" />}
                      </span>
                      <span>{topic.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {isAdmin && (
              <div className="flex items-center justify-end border-t border-[#E5EAF2] pt-4">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Saving…' : 'Save Briefing Preferences'}
                </button>
              </div>
            )}
          </form>

          {/* Account Password */}
          <form
            onSubmit={handlePasswordSubmit}
            className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-[#182235]">
                Account Password
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                {user.hasPassword
                  ? 'Update the password used with your Email ID to sign in.'
                  : 'Create a password so you can sign in with Email ID and Password.'}
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              {user.hasPassword && (
                <div>
                  <label className="block text-xs font-semibold text-[#182235]">
                    Current Password
                  </label>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-[#182235]">New Password</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 8 characters"
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#182235]">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingPassword}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] bg-white px-4 py-2 text-xs font-semibold text-[#182235] hover:bg-slate-50 disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {savingPassword
                  ? 'Updating…'
                  : user.hasPassword
                    ? 'Update Password'
                    : 'Set Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* GROUP 2: INTEGRATIONS */}
      {activeTab === 'integrations' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#182235]">
                  Google Workspace &amp; Spreadsheet Sync (Optional)
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Connect Google only if you want to sync archived articles into Google Sheets or send briefings via Gmail.
                </p>
              </div>
              {googleUser && (
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  className="rounded-lg border border-[#E5EAF2] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-slate-50"
                >
                  Disconnect ({googleUser.email})
                </button>
              )}
            </div>

            {!googleUser ? (
              <div className="max-w-xs">
                <GoogleSignInButton onClick={onGoogleSignIn} label="Connect Google Workspace" />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4">
                <button
                  type="button"
                  onClick={handleSyncSheet}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#6558F5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {settings.spreadsheetId ? 'Sync Google Sheet' : 'Create Google Sheet'}
                </button>
                {settings.spreadsheetUrl && (
                  <a
                    href={settings.spreadsheetUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#6558F5] hover:underline"
                  >
                    Open Linked Spreadsheet
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSave}
            className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-semibold text-[#182235]">
                Email Delivery Provider (Optional)
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Choose how scheduled daily emails are dispatched. Server providers send unattended even when your browser is closed.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-[#182235]">Preferred Provider</label>
                <select
                  value={deliveryProvider}
                  onChange={(e) => setDeliveryProvider(e.target.value as EmailDeliveryProvider)}
                  disabled={!isAdmin}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm text-[#182235] disabled:bg-slate-50"
                >
                  <option value="auto">Automatic (Resend / SendGrid / Postmark)</option>
                  <option value="resend">Resend</option>
                  <option value="sendgrid">SendGrid</option>
                  <option value="postmark">Postmark</option>
                  <option value="gmail">Gmail (Browser OAuth)</option>
                </select>
              </div>
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3 text-xs text-[#475569]">
                <div className="font-semibold text-[#182235]">Provider Availability</div>
                <div className="mt-1 space-y-0.5">
                  <div>Resend: {emailCapabilities.resendConfigured ? 'Configured' : 'Not set'}</div>
                  <div>SendGrid: {emailCapabilities.sendgridConfigured ? 'Configured' : 'Not set'}</div>
                  <div>Postmark: {emailCapabilities.postmarkConfigured ? 'Configured' : 'Not set'}</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EAF2] pt-4">
              <button
                type="button"
                onClick={handleSendTestEmail}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-3.5 py-2 text-xs font-semibold text-[#182235] hover:bg-slate-50 disabled:opacity-50"
              >
                <Mail className="h-3.5 w-3.5" />
                Send Test Email
              </button>
              {isAdmin && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Provider
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* GROUP 3: ADVANCED */}
      {activeTab === 'advanced' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSave}
            className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#182235]">
                  Collection, Retention &amp; Regions
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Fine-tune lookback windows, digest limits, retention, and regional coverage. Manage feeds and rules from Source Library and Categories &amp; Rules.
                </p>
              </div>
              {onReplayTour && (
                <button
                  type="button"
                  onClick={onReplayTour}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-slate-50"
                >
                  <Compass className="h-3.5 w-3.5" />
                  Replay Tour
                </button>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-semibold text-[#182235]">Lookback (Hours)</label>
                <input
                  type="number"
                  min={6}
                  max={168}
                  value={lookbackHours}
                  onChange={(e) => setLookbackHours(Number(e.target.value))}
                  disabled={!isAdmin}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#182235]">Max Articles / Digest</label>
                <input
                  type="number"
                  min={5}
                  max={100}
                  value={maxArticles}
                  onChange={(e) => setMaxArticles(Number(e.target.value))}
                  disabled={!isAdmin}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#182235]">Retention (Days)</label>
                <input
                  type="number"
                  min={7}
                  max={365}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value))}
                  disabled={!isAdmin}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#182235]">If No New Stories</label>
                <select
                  value={noNewsBehavior}
                  onChange={(e) => setNoNewsBehavior(e.target.value as NoNewsBehavior)}
                  disabled={!isAdmin}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm disabled:bg-slate-50"
                >
                  <option value="skip">Skip sending email</option>
                  <option value="short_notice">Send short notice</option>
                </select>
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#182235]">Regions</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {REGIONS.map((r) => {
                  const selected = regions.includes(r.code);
                  return (
                    <button
                      key={r.code}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => toggleRegion(r.code)}
                      className={`rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-60 ${
                        selected
                          ? 'border-[#6558F5] bg-[#F5F4FF] text-[#6558F5]'
                          : 'border-[#E5EAF2] bg-white text-[#64748B] hover:bg-slate-50'
                      }`}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {isAdmin && (
              <div className="flex justify-end border-t border-[#E5EAF2] pt-4">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Advanced Settings
                </button>
              </div>
            )}
          </form>

          {/* Team & Roles */}
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-[#182235]">
                Team &amp; Roles
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Admins manage settings and team access. Editors curate sources and briefings. Viewers read archived stories.
              </p>
            </div>

            {isAdmin && (
              <form
                onSubmit={handleInviteMember}
                className="grid gap-3 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4 sm:grid-cols-4"
              >
                <input
                  type="text"
                  placeholder="Full name (optional)"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs"
                />
                <input
                  type="email"
                  required
                  placeholder="colleague@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                  className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs"
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                  <option value="admin">Admin</option>
                </select>
                <button
                  type="submit"
                  disabled={teamBusy}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#6558F5] px-3 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Invite
                </button>
              </form>
            )}

            {issuedResetInfo && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-[#182235]">
                <div>
                  Temporary reset code for <strong>{issuedResetInfo.email}</strong> (expires in{' '}
                  {issuedResetInfo.expiresInMinutes}m):{' '}
                  <code className="font-mono-tabular font-semibold">
                    {issuedResetInfo.resetToken}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={copyResetToken}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#6558F5]"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </button>
              </div>
            )}

            {loadingMembers ? (
              <div className="py-4 text-xs text-[#64748B]">Loading workspace members…</div>
            ) : (
              <div className="divide-y divide-[#E5EAF2] rounded-lg border border-[#E5EAF2]">
                {members.map((m) => (
                  <div
                    key={m.userId || m.email}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-[#182235]">{m.name || m.email}</div>
                      <div className="text-[#64748B]">
                        {m.email} · {m.hasPassword ? 'Registered' : 'Pending / Google'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {isAdmin ? (
                        <>
                          <select
                            value={m.role}
                            disabled={teamBusy}
                            onChange={(e) =>
                              handleChangeRole(m.userId || m.email, e.target.value as WorkspaceRole)
                            }
                            className="rounded-md border border-[#E5EAF2] bg-white px-2.5 py-1 text-xs font-medium"
                          >
                            <option value="admin">Admin</option>
                            <option value="editor">Editor</option>
                            <option value="viewer">Viewer</option>
                          </select>
                          {m.hasPassword && (
                            <button
                              type="button"
                              onClick={() => handleIssueResetToken(m.userId || m.email)}
                              disabled={teamBusy}
                              className="rounded-md border border-[#E5EAF2] px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-slate-50"
                            >
                              Reset Code
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(m.userId || m.email)}
                            disabled={teamBusy}
                            aria-label="Remove member"
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-[#DC5555]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <span className="font-semibold uppercase text-[#64748B]">{m.role}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Execution Logs */}
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#182235]">
                Execution Logs
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                History of manual and scheduled collection runs.
              </p>
            </div>
            <ExecutionLogs logs={logs} />
          </div>
        </div>
      )}

      {confirmModal && (
        <ConfirmDialog
          open={true}
          title={confirmModal.title}
          description={confirmModal.description}
          affectedDetails={confirmModal.details}
          confirmLabel="Confirm"
          onConfirm={confirmModal.onConfirm}
          onCancel={() => setConfirmModal(null)}
        />
      )}
    </div>
  );
};
