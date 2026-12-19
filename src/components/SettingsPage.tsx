import React, { useEffect, useState } from 'react';
import {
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
  const [activeTab, setActiveTab] = useState<'general' | 'team' | 'logs'>('general');
  const isAdmin = (user.role || 'admin') === 'admin';

  const [workspaceName, setWorkspaceName] = useState(
    settings.workspaceName || user.activeWorkspaceName || 'Primary Intelligence Workspace'
  );
  const [recipientEmail, setRecipientEmail] = useState(settings.recipientEmail);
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
    if (activeTab === 'team') {
      loadMembers();
    }
  }, [activeTab, user.activeWorkspaceId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      onNotify('Only workspace Admins can save workspace settings.', 'error');
      return;
    }
    setSaving(true);
    try {
      await api.updateSettings({
        workspaceName: workspaceName.trim(),
        recipientEmail: recipientEmail.trim(),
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
          ? 'Login password updated successfully.'
          : 'Login password created. You can now sign in with Email ID & Password.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update password.', 'error');
    } finally {
      setSavingPassword(false);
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
        settings.automationActive ? 'Daily automation paused.' : 'Daily automation resumed.',
        'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update schedule.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const canSendViaServer = emailCapabilities.anyConfigured && deliveryProvider !== 'gmail';

  const handleConfirmTestEmail = () => {
    if (!recipientEmail.trim()) {
      onNotify('Enter a recipient email address first.', 'error');
      return;
    }
    if (!canSendViaServer && !accessToken) {
      onNotify('Configure a server email provider secret or connect Google Workspace to send a test email.', 'error');
      return;
    }

    const viaLabel = canSendViaServer ? 'Server Email Provider' : 'Gmail';
    setConfirmModal({
      title: `Send Test Email via ${viaLabel}?`,
      description: `Verify ${viaLabel} delivery to ${recipientEmail.trim()}.`,
      details: [`Recipient: ${recipientEmail.trim()}`, `Timezone: ${timezone} · ${String(deliveryHour).padStart(2, '0')}:00`],
      onConfirm: async () => {
        setSaving(true);
        try {
          if (canSendViaServer) {
            const res = await api.sendDigestViaServer({ isTest: true, toEmail: recipientEmail.trim() });
            onNotify(`Test email dispatched via ${res.provider} to ${recipientEmail.trim()}.`, 'success');
          } else if (accessToken) {
            await sendHtmlEmailViaGmail({
              accessToken,
              toEmail: recipientEmail.trim(),
              subject: 'AI Intelligence Daily — Settings Test Email',
              textBody: 'Your AI Intelligence Daily settings and Gmail integration are verified.',
              htmlBody: `<div style="font-family:Arial,sans-serif;padding:24px;background:#F5F7FB;"><div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #E5EAF2;border-radius:10px;padding:24px;"><h2 style="margin:0 0 8px;color:#182235;">AI Intelligence Daily</h2><p style="margin:0;color:#334155;font-size:14px;">Delivery test verified for ${recipientEmail.trim()} (${timezone} at ${String(deliveryHour).padStart(2, '0')}:00).</p></div></div>`,
            });
            onNotify(`Test email sent via Gmail to ${recipientEmail.trim()}.`, 'success');
          }
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Test email failed.', 'error');
        } finally {
          setSaving(false);
          setConfirmModal(null);
        }
      },
    });
  };

  const handleConfirmSyncSheets = () => {
    if (!accessToken) {
      onNotify('Connect Google Workspace above first to sync Google Sheets.', 'error');
      return;
    }
    setConfirmModal({
      title: settings.spreadsheetId ? 'Synchronize Google Sheets Archive?' : 'Create AI Intelligence Database Sheet?',
      description: 'Write current archive, source registry, settings, execution logs, category config, and weekly insights to Google Sheets.',
      details: [`Articles: ${archive.length} · Sources: ${sources.length} · Logs: ${logs.length}`],
      onConfirm: async () => {
        setSaving(true);
        try {
          const res = await createOrSyncIntelligenceSpreadsheet({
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
            spreadsheetId: res.spreadsheetId,
            spreadsheetUrl: res.spreadsheetUrl,
          });
          await onRefresh();
          onNotify(`Synced ${res.rowsWritten} rows to Google Sheets.`, 'success');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Sheets sync failed.', 'error');
        } finally {
          setSaving(false);
          setConfirmModal(null);
        }
      },
    });
  };

  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) {
      onNotify('Enter the member email address.', 'error');
      return;
    }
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
      await onRefresh();
      onNotify(`Added ${inviteEmail.trim()} as ${inviteRole}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to invite member.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleRoleChange = async (memberKey: string, nextRole: WorkspaceRole) => {
    setTeamBusy(true);
    try {
      const res = await api.updateMemberRole(memberKey, nextRole);
      setMembers(res.members);
      await onRefresh();
      onNotify('Member role updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update role.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleRemoveMember = async (memberKey: string, memberEmail: string) => {
    setTeamBusy(true);
    try {
      const res = await api.removeMember(memberKey);
      setMembers(res.members);
      await onRefresh();
      onNotify(`Removed ${memberEmail} from workspace.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove member.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const handleIssueMemberReset = async (memberKey: string) => {
    setTeamBusy(true);
    try {
      const res = await api.createMemberResetLink(memberKey);
      setIssuedResetInfo(res);
      onNotify(`Generated 15-minute reset code for ${res.email}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate reset code.', 'error');
    } finally {
      setTeamBusy(false);
    }
  };

  const providerSummary = [
    emailCapabilities.resendConfigured ? 'Resend (Active)' : null,
    emailCapabilities.sendgridConfigured ? 'SendGrid (Active)' : null,
    emailCapabilities.postmarkConfigured ? 'Postmark (Active)' : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#182235]">Settings</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Manage your account, server email delivery, team roles, schedule, and execution logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onReplayTour && (
            <button
              type="button"
              onClick={onReplayTour}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E5EAF2] bg-white px-3.5 py-2 text-xs font-semibold text-[#182235] hover:bg-slate-50 whitespace-nowrap"
            >
              <Compass className="h-4 w-4 text-[#6558F5]" />
              Replay Interface Tour
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={handleToggleAutomation}
              disabled={saving}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap ${
                settings.automationActive
                  ? 'border border-[#E5EAF2] bg-white text-[#182235] hover:bg-slate-50'
                  : 'bg-[#21A67A] text-white hover:bg-[#1A8A65]'
              }`}
            >
              {settings.automationActive ? (
                <>
                  <PauseCircle className="h-4 w-4 text-[#D97706]" />
                  Pause Daily Automation
                </>
              ) : (
                <>
                  <PlayCircle className="h-4 w-4" />
                  Resume Daily Automation
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Section Tabs: Preferences & Account | Team & Roles | Execution Logs */}
      <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => setActiveTab('general')}
          className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
            activeTab === 'general' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B] hover:text-[#182235]'
          }`}
        >
          Preferences &amp; Account
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('team')}
          className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
            activeTab === 'team' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B] hover:text-[#182235]'
          }`}
        >
          Team &amp; Roles
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('logs')}
          className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
            activeTab === 'logs' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B] hover:text-[#182235]'
          }`}
        >
          Execution Logs ({logs.length})
        </button>
      </div>

      {activeTab === 'logs' ? (
        <ExecutionLogs logs={logs} />
      ) : activeTab === 'team' ? (
        <div className="space-y-6">
          {/* Invite Member Card */}
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-[#182235]">
                  Workspace Members · {settings.workspaceName || user.activeWorkspaceName}
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Your role: <strong className="text-[#182235]">{user.role || 'admin'}</strong> · Admins manage team &amp; schedule; Editors curate sources &amp; insights; Viewers read briefings.
                </p>
              </div>
            </div>

            {isAdmin && (
              <form onSubmit={handleInviteMember} className="grid gap-3 border-t border-[#E5EAF2] pt-4 sm:grid-cols-4">
                <div>
                  <label htmlFor="inv-name" className="block text-xs font-semibold text-[#182235]">
                    Member Name
                  </label>
                  <input
                    id="inv-name"
                    type="text"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Jordan Lee"
                    disabled={teamBusy}
                    className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="inv-email" className="block text-xs font-semibold text-[#182235]">
                    Email ID
                  </label>
                  <input
                    id="inv-email"
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="jordan@company.com"
                    disabled={teamBusy}
                    className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="inv-role" className="block text-xs font-semibold text-[#182235]">
                    Role
                  </label>
                  <select
                    id="inv-role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                    disabled={teamBusy}
                    className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm"
                  >
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div className="flex items-end">
                  <button
                    type="submit"
                    disabled={teamBusy}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-60 whitespace-nowrap"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Add Member
                  </button>
                </div>
              </form>
            )}

            {issuedResetInfo && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6558F5]/40 bg-indigo-50/50 p-3.5 text-xs">
                <div>
                  <div className="font-semibold text-[#182235]">
                    Reset Code for {issuedResetInfo.email} (valid {issuedResetInfo.expiresInMinutes} min)
                  </div>
                  <div className="font-mono-tabular mt-1 text-[#475569]">{issuedResetInfo.resetToken}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(issuedResetInfo.resetToken);
                      onNotify('Reset code copied to clipboard.', 'success');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF2] bg-white px-3 py-1.5 font-semibold text-[#182235] hover:bg-slate-50"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy Code
                  </button>
                  <button
                    type="button"
                    onClick={() => setIssuedResetInfo(null)}
                    className="text-[#64748B] hover:text-[#182235]"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {/* Members Table */}
            <div className="overflow-x-auto border-t border-[#E5EAF2] pt-3">
              {loadingMembers ? (
                <div className="py-6 text-center text-xs text-[#64748B]">Loading team members…</div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E5EAF2] text-[#64748B]">
                      <th className="py-2.5 pr-4 font-semibold">Member</th>
                      <th className="py-2.5 pr-4 font-semibold">Email ID</th>
                      <th className="py-2.5 pr-4 font-semibold">Role</th>
                      <th className="py-2.5 pr-4 font-semibold">Status</th>
                      {isAdmin && <th className="py-2.5 text-right font-semibold">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => (
                      <tr key={m.email} className="border-b border-[#E5EAF2] last:border-b-0">
                        <td className="py-3 pr-4 font-medium text-[#182235]">{m.name}</td>
                        <td className="py-3 pr-4 text-[#475569]">{m.email}</td>
                        <td className="py-3 pr-4">
                          {isAdmin ? (
                            <select
                              value={m.role}
                              disabled={teamBusy}
                              onChange={(e) => handleRoleChange(m.email, e.target.value as WorkspaceRole)}
                              className="rounded-md border border-[#E5EAF2] bg-white px-2 py-1 text-xs font-medium text-[#182235]"
                            >
                              <option value="admin">Admin</option>
                              <option value="editor">Editor</option>
                              <option value="viewer">Viewer</option>
                            </select>
                          ) : (
                            <span className="capitalize text-[#182235]">{m.role}</span>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-[#64748B]">
                          {m.hasPassword ? 'Active' : 'Invited / Google'}
                        </td>
                        {isAdmin && (
                          <td className="py-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              {m.userId && !m.userId.startsWith('pending-') && (
                                <button
                                  type="button"
                                  disabled={teamBusy}
                                  onClick={() => handleIssueMemberReset(m.email)}
                                  className="text-xs font-medium text-[#6558F5] hover:underline whitespace-nowrap"
                                >
                                  Reset Code
                                </button>
                              )}
                              {m.email.toLowerCase() !== user.email.toLowerCase() && (
                                <button
                                  type="button"
                                  disabled={teamBusy}
                                  onClick={() => handleRemoveMember(m.email, m.email)}
                                  aria-label={`Remove ${m.email}`}
                                  className="rounded p-1 text-[#DC5555] hover:bg-red-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Account & Password Card */}
          <form onSubmit={handlePasswordSubmit} className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-[#182235]">
                  Account &amp; Login Password
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Signed in as <strong className="text-[#182235]">{user.name}</strong> ({user.email})
                </p>
              </div>
              <span className="text-xs font-medium text-[#21A67A]">
                {user.hasPassword ? 'Email + Password Active' : 'Password Not Set Yet'}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              {user.hasPassword && (
                <div>
                  <label htmlFor="pw-current" className="block text-xs font-semibold text-[#182235]">
                    Current Password
                  </label>
                  <input
                    id="pw-current"
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Current password"
                    className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
              )}
              <div>
                <label htmlFor="pw-new" className="block text-xs font-semibold text-[#182235]">
                  {user.hasPassword ? 'New Password' : 'Set Login Password'}
                </label>
                <input
                  id="pw-new"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min 8 characters"
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="pw-confirm" className="block text-xs font-semibold text-[#182235]">
                  Confirm Password
                </label>
                <input
                  id="pw-confirm"
                  type="password"
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingPassword}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] bg-white px-4 py-2 text-xs font-semibold text-[#182235] hover:bg-slate-50 whitespace-nowrap"
              >
                <KeyRound className="h-3.5 w-3.5 text-[#6558F5]" />
                {savingPassword
                  ? 'Updating…'
                  : user.hasPassword
                    ? 'Update Password'
                    : 'Save Login Password'}
              </button>
            </div>
          </form>

          {/* Server-Side Automated Email Delivery Status Card */}
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[#182235]">
                Server-Side Automated Email Delivery
              </h2>
              <span
                className={`text-xs font-semibold ${
                  emailCapabilities.anyConfigured ? 'text-[#21A67A]' : 'text-[#64748B]'
                }`}
              >
                {emailCapabilities.anyConfigured ? providerSummary : 'Using Browser Gmail / In-App Digest'}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-[#64748B]">
              {emailCapabilities.anyConfigured
                ? `Scheduled daily briefings send automatically from ${emailCapabilities.fromAddress} even when nobody is logged in.`
                : 'Add RESEND_API_KEY, SENDGRID_API_KEY, or POSTMARK_SERVER_TOKEN in AI Studio Secrets for unattended scheduled email delivery without Gmail sign-in.'}
            </p>
          </div>

          {/* Optional Google Workspace Integration Panel */}
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
            <h2 className="font-display text-base font-semibold text-[#182235]">
              Google Workspace Integration (Optional)
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Connect Google optionally to sync team snapshots to Cloud Sync &amp; Google Sheets or send manually through Gmail.
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div>
                <div className="text-[#334155]">
                  {googleUser && accessToken
                    ? `Connected as ${googleUser.email}`
                    : 'Not connected — in-app daily collection and Briefing Cards remain active.'}
                </div>
                {settings.spreadsheetId && (
                  <div className="mt-1 flex items-center gap-2 text-[#64748B]">
                    <span>Spreadsheet ID: {settings.spreadsheetId}</span>
                    {settings.spreadsheetUrl && (
                      <a
                        href={settings.spreadsheetUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[#6558F5] hover:underline"
                      >
                        Open Sheet <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {googleUser && accessToken ? (
                  <>
                    <button
                      type="button"
                      onClick={handleConfirmSyncSheets}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-3 py-2 text-xs font-semibold text-[#182235] hover:bg-slate-50 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Sync Google Sheet
                    </button>
                    <button
                      type="button"
                      onClick={onGoogleSignOut}
                      className="rounded-lg border border-[#E5EAF2] px-3 py-2 text-xs font-medium text-[#64748B] hover:bg-slate-50 whitespace-nowrap"
                    >
                      Disconnect Google
                    </button>
                  </>
                ) : (
                  <GoogleSignInButton onClick={onGoogleSignIn} label="Connect Google" />
                )}
              </div>
            </div>
          </div>

          {/* Main Schedule & Digest Configuration Form */}
          <form onSubmit={handleSave} className="rounded-xl border border-[#E5EAF2] bg-white p-6 space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="set-ws-name" className="block text-xs font-semibold text-[#182235]">
                  Workspace Name
                </label>
                <input
                  id="set-ws-name"
                  type="text"
                  disabled={!isAdmin}
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="set-provider" className="block text-xs font-semibold text-[#182235]">
                  Preferred Delivery Channel
                </label>
                <select
                  id="set-provider"
                  disabled={!isAdmin}
                  value={deliveryProvider}
                  onChange={(e) => setDeliveryProvider(e.target.value as EmailDeliveryProvider)}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm disabled:bg-slate-50"
                >
                  <option value="auto">Auto (Server Provider if configured, else Gmail)</option>
                  <option value="resend" disabled={!emailCapabilities.resendConfigured}>
                    Resend {emailCapabilities.resendConfigured ? '(Ready)' : '(Key not set)'}
                  </option>
                  <option value="sendgrid" disabled={!emailCapabilities.sendgridConfigured}>
                    SendGrid {emailCapabilities.sendgridConfigured ? '(Ready)' : '(Key not set)'}
                  </option>
                  <option value="postmark" disabled={!emailCapabilities.postmarkConfigured}>
                    Postmark {emailCapabilities.postmarkConfigured ? '(Ready)' : '(Token not set)'}
                  </option>
                  <option value="gmail">Gmail (Connected Google Session)</option>
                </select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="set-email" className="block text-xs font-semibold text-[#182235]">
                  Digest Recipient Email
                </label>
                <div className="mt-1.5 flex gap-2">
                  <input
                    id="set-email"
                    type="email"
                    disabled={!isAdmin}
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="flex-1 rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none disabled:bg-slate-50"
                  />
                  {(canSendViaServer || accessToken) && (
                    <button
                      type="button"
                      onClick={handleConfirmTestEmail}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF2] px-3 py-2 text-xs font-semibold text-[#182235] hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Test Email
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="set-tz" className="block text-xs font-semibold text-[#182235]">
                    Time Zone
                  </label>
                  <select
                    id="set-tz"
                    disabled={!isAdmin}
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm disabled:bg-slate-50"
                  >
                    {TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="set-hour" className="block text-xs font-semibold text-[#182235]">
                    Daily Hour
                  </label>
                  <select
                    id="set-hour"
                    disabled={!isAdmin}
                    value={deliveryHour}
                    onChange={(e) => setDeliveryHour(Number(e.target.value))}
                    className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm disabled:bg-slate-50"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-4">
              <div>
                <label htmlFor="set-lookback" className="block text-xs font-semibold text-[#182235]">
                  Lookback (hours)
                </label>
                <input
                  id="set-lookback"
                  type="number"
                  min={6}
                  max={168}
                  disabled={!isAdmin}
                  value={lookbackHours}
                  onChange={(e) => setLookbackHours(Number(e.target.value) || 24)}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="set-max" className="block text-xs font-semibold text-[#182235]">
                  Max Digest Articles
                </label>
                <input
                  id="set-max"
                  type="number"
                  min={5}
                  max={100}
                  disabled={!isAdmin}
                  value={maxArticles}
                  onChange={(e) => setMaxArticles(Number(e.target.value) || 30)}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
              <div>
                <label htmlFor="set-nonews" className="block text-xs font-semibold text-[#182235]">
                  No-News Behavior
                </label>
                <select
                  id="set-nonews"
                  disabled={!isAdmin}
                  value={noNewsBehavior}
                  onChange={(e) => setNoNewsBehavior(e.target.value as NoNewsBehavior)}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm disabled:bg-slate-50"
                >
                  <option value="short_notice">Send Short Notice</option>
                  <option value="skip">Skip Empty Digest</option>
                </select>
              </div>
              <div>
                <label htmlFor="set-retention" className="block text-xs font-semibold text-[#182235]">
                  Retention (days)
                </label>
                <input
                  id="set-retention"
                  type="number"
                  min={7}
                  max={365}
                  disabled={!isAdmin}
                  value={retentionDays}
                  onChange={(e) => setRetentionDays(Number(e.target.value) || 90)}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold text-[#182235]">Regional Editions</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {REGIONS.map((r) => {
                  const selected = regions.includes(r.code);
                  return (
                    <button
                      key={r.code}
                      type="button"
                      disabled={!isAdmin}
                      onClick={() =>
                        setRegions((prev) =>
                          selected ? prev.filter((x) => x !== r.code) : [...prev, r.code]
                        )
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                        selected
                          ? 'border-[#6558F5] bg-[#6558F5] text-white'
                          : 'border-[#E5EAF2] bg-white text-[#334155]'
                      } disabled:opacity-70`}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EAF2] pt-4">
              <div className="text-xs text-[#64748B]">
                Manage active intelligence categories and keyword weights under <strong>Categories &amp; Rules</strong>.
              </div>
              {isAdmin && (
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6] whitespace-nowrap"
                >
                  <Save className="h-4 w-4" />
                  {saving ? 'Saving…' : 'Save Settings'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {confirmModal && (
        <ConfirmDialog
          open={true}
          title={confirmModal.title}
          description={confirmModal.description}
          affectedDetails={confirmModal.details}
          loading={saving}
          onConfirm={confirmModal.onConfirm}
          onCancel={() => setConfirmModal(null)}
        />
      )}
    </div>
  );
};
