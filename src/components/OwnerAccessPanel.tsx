import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Copy,
  KeyRound,
  MailPlus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {
  addAllowedEmails,
  getInviteConfig,
  removeAllowedEmail,
  removeInvitePass,
  saveInviteConfig,
  updateAllowedEmailTier,
  updateInvitePassTier,
} from '../lib/vocabStore';
import type { AllowedEmailEntry, InviteConfig, InvitePassEntry, PlanTier } from '../types';

interface OwnerAccessPanelProps {
  ownerUser: User;
  allowedEmails: AllowedEmailEntry[];
  invitePasses: InvitePassEntry[];
}

function generateRandomInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return `KALIMA-${suffix}`;
}

export const OwnerAccessPanel: React.FC<OwnerAccessPanelProps> = ({
  ownerUser,
  allowedEmails,
  invitePasses,
}) => {
  const [inviteConfig, setInviteConfig] = useState<InviteConfig | null>(null);
  const [inviteEnabled, setInviteEnabled] = useState(true);
  const [inviteCode, setInviteCode] = useState('');
  const [maxRedemptions, setMaxRedemptions] = useState(100);
  const [inviteLoading, setInviteLoading] = useState(true);
  const [inviteSaving, setInviteSaving] = useState(false);
  const [inviteStatusMsg, setInviteStatusMsg] = useState<string | null>(null);
  const [inviteErrorMsg, setInviteErrorMsg] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<'link' | 'code' | null>(null);

  const [emailsInput, setEmailsInput] = useState('');
  const [emailNote, setEmailNote] = useState('');
  const [newEmailTier, setNewEmailTier] = useState<PlanTier>('free');
  const [emailSaving, setEmailSaving] = useState(false);
  const [updatingTierId, setUpdatingTierId] = useState<string | null>(null);
  const [emailStatusMsg, setEmailStatusMsg] = useState<string | null>(null);
  const [emailErrorMsg, setEmailErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const cfg = await getInviteConfig();
        if (!active) return;
        setInviteConfig(cfg);
        if (cfg) {
          setInviteEnabled(cfg.enabled);
          setInviteCode(cfg.code);
          setMaxRedemptions(cfg.maxRedemptions);
        } else {
          setInviteCode(generateRandomInviteCode());
          setInviteEnabled(false);
        }
      } catch (err) {
        if (active) {
          setInviteErrorMsg(err instanceof Error ? err.message : 'Could not load invite settings.');
        }
      } finally {
        if (active) setInviteLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteSaving(true);
    setInviteErrorMsg(null);
    setInviteStatusMsg(null);
    try {
      const saved = await saveInviteConfig(ownerUser, {
        enabled: inviteEnabled,
        code: inviteCode,
        maxRedemptions,
      });
      setInviteConfig(saved);
      setInviteStatusMsg(
        saved.enabled
          ? `Invite code "${saved.code}" is active.`
          : 'Invite code saved (currently disabled).'
      );
    } catch (err) {
      setInviteErrorMsg(err instanceof Error ? err.message : 'Could not save invite code.');
    } finally {
      setInviteSaving(false);
    }
  };

  const handleCopy = async (kind: 'link' | 'code') => {
    const cleanCode = inviteCode.trim();
    if (!cleanCode) return;
    const text =
      kind === 'link'
        ? `${window.location.origin}/?invite=${encodeURIComponent(cleanCode)}`
        : cleanCode;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(kind);
      setTimeout(() => setCopiedType(null), 2000);
    } catch {
      setInviteErrorMsg('Could not copy to clipboard.');
    }
  };

  const handleAddEmails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailsInput.trim()) return;
    setEmailSaving(true);
    setEmailErrorMsg(null);
    setEmailStatusMsg(null);
    try {
      const result = await addAllowedEmails(ownerUser, emailsInput, emailNote, newEmailTier);
      if (result.added.length > 0) {
        setEmailsInput('');
        setEmailNote('');
        setNewEmailTier('free');
        setEmailStatusMsg(
          `Added ${result.added.length} ${result.added.length === 1 ? 'email' : 'emails'} to the allowlist.`
        );
      }
      if (result.invalid.length > 0) {
        setEmailErrorMsg(`Skipped invalid email(s): ${result.invalid.join(', ')}`);
      }
    } catch (err) {
      setEmailErrorMsg(err instanceof Error ? err.message : 'Could not update allowlist.');
    } finally {
      setEmailSaving(false);
    }
  };

  const handleToggleEmailTier = async (entry: AllowedEmailEntry, nextTier: PlanTier) => {
    if (entry.tier === nextTier) return;
    setEmailErrorMsg(null);
    setUpdatingTierId(`email:${entry.emailKey}`);
    try {
      await updateAllowedEmailTier(entry.emailKey, nextTier);
    } catch (err) {
      setEmailErrorMsg(err instanceof Error ? err.message : 'Could not update user plan tier.');
    } finally {
      setUpdatingTierId(null);
    }
  };

  const handleTogglePassTier = async (pass: InvitePassEntry, nextTier: PlanTier) => {
    if (pass.tier === nextTier) return;
    setInviteErrorMsg(null);
    setUpdatingTierId(`pass:${pass.uid}`);
    try {
      await updateInvitePassTier(pass.uid, nextTier);
    } catch (err) {
      setInviteErrorMsg(err instanceof Error ? err.message : 'Could not update invite user tier.');
    } finally {
      setUpdatingTierId(null);
    }
  };

  const handleRemoveEmail = async (emailKey: string) => {
    setEmailErrorMsg(null);
    try {
      await removeAllowedEmail(emailKey);
    } catch (err) {
      setEmailErrorMsg(err instanceof Error ? err.message : 'Could not remove email.');
    }
  };

  const handleRevokePass = async (uid: string) => {
    setInviteErrorMsg(null);
    try {
      await removeInvitePass(uid);
    } catch (err) {
      setInviteErrorMsg(err instanceof Error ? err.message : 'Could not revoke invite pass.');
    }
  };

  const renderTierToggle = (
    currentTier: PlanTier,
    busy: boolean,
    labelTarget: string,
    onChange: (tier: PlanTier) => void
  ) => (
    <div
      role="group"
      aria-label={`Plan tier for ${labelTarget}`}
      className="inline-flex items-center border border-slate-200 rounded-md overflow-hidden shrink-0"
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => onChange('free')}
        className={`px-2 py-1 text-[11px] font-medium transition-colors ${
          currentTier === 'free'
            ? 'bg-slate-800 text-white'
            : 'bg-white text-slate-600 hover:bg-slate-50'
        }`}
      >
        Free
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => onChange('premium')}
        className={`px-2 py-1 text-[11px] font-semibold transition-colors ${
          currentTier === 'premium'
            ? 'bg-teal-700 text-white'
            : 'bg-white text-slate-600 hover:bg-slate-50'
        }`}
      >
        Premium
      </button>
    </div>
  );

  return (
    <section
      aria-label="Owner Access & Invites"
      className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Owner Access &amp; Plan Tiers</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Admin stays on Google ({ownerUser.email}). Free gives 1 custom AI video/wk (≤15m uncaptioned) &amp; 10 words/wk; Premium gives unlimited captioned videos, 15 uncaptioned AI videos/mo (≤45m), &amp; 200 words/mo.
            </p>
          </div>
        </div>
        <div className="text-xs text-slate-500 font-mono-tabular shrink-0">
          {allowedEmails.length} allowlisted · {invitePasses.length} via code
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Email Allowlist Column */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <MailPlus className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-semibold text-slate-900">Email Allowlist</h3>
          </div>

          <form onSubmit={handleAddEmails} className="space-y-2.5">
            <textarea
              rows={2}
              value={emailsInput}
              onChange={(e) => setEmailsInput(e.target.value)}
              placeholder="Add friend emails (comma or line separated), e.g. friend@outlook.com, sara@yahoo.com"
              className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
            />
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={emailNote}
                onChange={(e) => setEmailNote(e.target.value)}
                maxLength={120}
                placeholder="Optional note (e.g. English class)"
                className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
              />
              <select
                value={newEmailTier}
                onChange={(e) => setNewEmailTier(e.target.value as PlanTier)}
                aria-label="Default plan tier for added emails"
                className="px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              >
                <option value="free">Free Tier</option>
                <option value="premium">Premium Tier</option>
              </select>
              <button
                type="submit"
                disabled={emailSaving || !emailsInput.trim()}
                className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                {emailSaving ? 'Adding...' : 'Allow Emails'}
              </button>
            </div>
          </form>

          {emailStatusMsg && <p className="text-xs text-teal-800 font-medium">{emailStatusMsg}</p>}
          {emailErrorMsg && <p className="text-xs text-rose-700 font-medium">{emailErrorMsg}</p>}

          <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto">
            {allowedEmails.length === 0 ? (
              <div className="p-4 text-xs text-slate-500">
                No emails added yet. Add a friend&apos;s Gmail or any other email above to pre-approve them.
              </div>
            ) : (
              allowedEmails.map((entry) => (
                <div
                  key={entry.emailKey}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-slate-900 truncate">{entry.email}</div>
                    {entry.note && <div className="text-slate-500 truncate">{entry.note}</div>}
                  </div>
                  {renderTierToggle(
                    entry.tier,
                    updatingTierId === `email:${entry.emailKey}`,
                    entry.email,
                    (nextTier) => void handleToggleEmailTier(entry, nextTier)
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRemoveEmail(entry.emailKey)}
                    title={`Remove ${entry.email}`}
                    aria-label={`Remove ${entry.email} from allowlist`}
                    className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Invite Code Column */}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-teal-700" />
            <h3 className="text-sm font-semibold text-slate-900">Invite Code &amp; Private Link</h3>
          </div>

          {inviteLoading ? (
            <div className="p-4 text-xs text-slate-500 border border-slate-200 rounded-xl">
              Loading invite settings...
            </div>
          ) : (
            <form onSubmit={handleSaveInvite} className="space-y-3 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-xs font-semibold text-slate-800">
                  Allow new friends to unlock with Invite Code (starts on Free)
                </span>
                <input
                  type="checkbox"
                  checked={inviteEnabled}
                  onChange={(e) => setInviteEnabled(e.target.checked)}
                  className="w-4 h-4 accent-teal-700 rounded"
                />
              </label>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="KALIMA-2026"
                  maxLength={64}
                  className="flex-1 px-3 py-2 text-xs sm:text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
                <button
                  type="button"
                  onClick={() => setInviteCode(generateRandomInviteCode())}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>New Code</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span>Cap:</span>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={maxRedemptions}
                    onChange={(e) => setMaxRedemptions(Number(e.target.value) || 100)}
                    aria-label="Maximum invite redemptions"
                    className="w-20 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>

                <div className="flex items-center gap-2">
                  {inviteConfig?.code && inviteConfig.enabled && (
                    <button
                      type="button"
                      onClick={() => void handleCopy('link')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 hover:bg-teal-100 rounded-lg transition-colors"
                    >
                      {copiedType === 'link' ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied Link</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy Invite Link</span>
                        </>
                      )}
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={inviteSaving}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors disabled:opacity-50"
                  >
                    {inviteSaving ? 'Saving...' : 'Save Code'}
                  </button>
                </div>
              </div>

              {inviteStatusMsg && <p className="text-xs text-teal-800 font-medium">{inviteStatusMsg}</p>}
              {inviteErrorMsg && <p className="text-xs text-rose-700 font-medium">{inviteErrorMsg}</p>}
            </form>
          )}

          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              <span>Friends Unlocked via Invite Code ({invitePasses.length})</span>
            </div>
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-40 overflow-y-auto">
              {invitePasses.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">
                  No one has redeemed an invite code yet.
                </div>
              ) : (
                invitePasses.map((pass) => (
                  <div
                    key={pass.uid}
                    className="px-3.5 py-2 flex items-center justify-between gap-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-slate-900 truncate">{pass.email}</div>
                      <div className="text-slate-500 font-mono">Code: {pass.inviteCode}</div>
                    </div>
                    {renderTierToggle(
                      pass.tier,
                      updatingTierId === `pass:${pass.uid}`,
                      pass.email,
                      (nextTier) => void handleTogglePassTier(pass, nextTier)
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRevokePass(pass.uid)}
                      title={`Revoke access for ${pass.email}`}
                      aria-label={`Revoke access for ${pass.email}`}
                      className="px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-md transition-colors shrink-0"
                    >
                      Revoke
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
