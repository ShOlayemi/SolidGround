"use client";

// ──────────────────────────────────────────────────────────────
// SolidGround AI — Results View (client component)
// ──────────────────────────────────────────────────────────────
// Blueprint version 2: a relationship skills score, must-haves and a
// preference profile. Preferences are not scored.

import { useState, useCallback, useEffect } from "react";
import Link from "next/link";
import type { BlueprintProfile } from "@/lib/scoring/profile";
import type { AssessmentCategory, RelationshipType } from "@/types";
import type { PairingWithNames, AIInsights } from "@/types";
import { Button } from "@/components/ui/Button";
import { createInvite } from "@/lib/pairings/actions";
import { trackEvent } from "@/lib/analytics/events";
import { AIInsightsSection } from "./AIInsightsSection";
import { partnerLabel } from "@/lib/mode";
import { MustHavesList, PreferenceProfile, SkillLists, SkillsSummary } from "./BlueprintProfileSections";
import { MatchPrioritiesPicker } from "./MatchPrioritiesPicker";

interface ResultsViewProps {
  profile: BlueprintProfile;
  sessionId: string;
  pairings?: PairingWithNames[];
  insights: AIInsights | null;
  canGenerate?: boolean;
  mode?: RelationshipType;
  priorities: AssessmentCategory[];
}

export function ResultsView({ profile, sessionId, pairings, insights, canGenerate = true, mode, priorities }: ResultsViewProps) {
  useEffect(() => { trackEvent("report_viewed", { report_type: "blueprint" }); }, []);

  const completedDate = profile.completedAt
    ? new Date(profile.completedAt).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
    : null;

  return (
    <div className="max-w-[960px] mx-auto py-8 md:py-12 px-4">
      <section className="text-center mb-16">
        <h1 className="text-[32px] md:text-[40px] leading-[1.15] font-semibold tracking-tight text-solid-text mb-2">
          Your {mode === "platonic" ? "Friendship" : "Compatibility"} Blueprint
        </h1>
        {completedDate && <p className="text-[15px] text-solid-text-secondary mb-10">Completed {completedDate}</p>}
        <SkillsSummary profile={profile} />
      </section>

      <section className="mb-16 space-y-4">
        <SkillLists profile={profile} />
        <MustHavesList profile={profile} />
      </section>

      <section className="mb-16">
        <h2 className="text-[22px] font-semibold tracking-tight text-solid-text mb-2">Your preferences</h2>
        <p className="text-[15px] text-solid-text-secondary mb-8">
          Where you lean on each topic. A match compares these with the other person&apos;s answers.
        </p>
        <PreferenceProfile profile={profile} />
      </section>

      <section className="mb-16">
        <MatchPrioritiesPicker initial={priorities} mode={mode} />
      </section>

      <AIInsightsSection sessionId={sessionId} initialInsights={insights} canGenerate={canGenerate} mode={mode} />

      <WhatNextSection sessionId={sessionId} pairings={pairings ?? []} mode={mode} />
    </div>
  );
}

/* ── What's Next Section ────────────────────────────────── */

function WhatNextSection({
  sessionId,
  pairings,
  mode,
}: {
  sessionId: string;
  pairings: PairingWithNames[];
  mode?: RelationshipType;
}) {
  const pLabel = partnerLabel(mode);
  const capitalizedPLabel = pLabel.charAt(0).toUpperCase() + pLabel.slice(1);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleGenerateInvite = useCallback(async () => {
    setGenerating(true);
    setInviteError(null);
    try {
      const result = await createInvite(sessionId);
      if (result.success && result.inviteCode) {
        setInviteCode(result.inviteCode);
        trackEvent("partner_invite_sent");
      } else {
        setInviteError(result.error ?? "Failed to generate invite link.");
      }
    } catch {
      setInviteError("Something went wrong. Please try again.");
    } finally {
      setGenerating(false);
    }
  }, [sessionId]);

  const handleCopy = useCallback(async () => {
    if (!inviteCode) return;
    const url = `${window.location.origin}/invite/${inviteCode}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Fallback
      const input = document.createElement("input");
      input.value = url;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  }, [inviteCode]);

  const hasCompletedPairings = pairings.some(
    (p) => p.status === "completed" && p.alignment_results,
  );

  return (
    <section className="bg-solid-surface border border-solid-border rounded-2xl p-8 md:p-10 text-center">
      <h2 className="text-[22px] font-semibold tracking-tight text-solid-text mb-3">
        What&apos;s Next?
      </h2>
      <p className="text-[15px] text-solid-text-secondary max-w-[480px] mx-auto mb-8">
        Your Compatibility Blueprint is just the start. Share it with a
        {pLabel}, retake it as you evolve, or explore what your results mean.
      </p>

      {/* CTA Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-[600px] mx-auto mb-8">
        {/* Invite Partner Card */}
        <div className="bg-solid-bg border border-solid-border rounded-xl p-5 text-left">
          <h3 className="text-[15px] font-semibold text-solid-text mb-2">
            Invite Your {capitalizedPLabel}
          </h3>
          <p className="text-[13px] text-solid-text-secondary mb-4">
            Share a link with your {pLabel} to compare compatibility profiles.
          </p>

          {inviteCode ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-solid-surface border border-solid-border rounded-lg px-3 py-2 text-[13px] text-solid-text truncate">
                  {typeof window !== "undefined"
                    ? `${window.location.origin}/invite/${inviteCode}`
                    : inviteCode}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCopy}
                  type="button"
                >
                  {copied ? "Copied!" : "Copy"}
                </Button>
              </div>
              <p className="text-[12px] text-solid-text-tertiary">
                Send this link to your {pLabel} to compare results.
              </p>
            </div>
          ) : (
            <>
              <Button
                variant="filled"
                size="sm"
                onClick={handleGenerateInvite}
                disabled={generating}
                type="button"
              >
                {generating ? "Generating..." : "Generate Invite Link"}
              </Button>
              {inviteError && (
                <p className="text-[12px] text-solid-error mt-2">
                  {inviteError}
                </p>
              )}
            </>
          )}
        </div>

        {/* View Pairings Card */}
        <div className="bg-solid-bg border border-solid-border rounded-xl p-5 text-left">
          <h3 className="text-[15px] font-semibold text-solid-text mb-2">
            View Pairings
          </h3>
          <p className="text-[13px] text-solid-text-secondary mb-4">
            {hasCompletedPairings
              ? `See your alignment results with ${pLabel}s who have accepted your invite.`
              : pairings.length > 0
                ? `You have pending invites waiting for a ${pLabel} to accept.`
                : `Once you and a ${pLabel} compare profiles, your results appear here.`}
          </p>
          {pairings.length > 0 ? (
            <Link href="/dashboard/pairings">
              <Button variant="outline" size="sm">
                View Pairings ({pairings.length})
              </Button>
            </Link>
          ) : (
            <span className="text-[13px] text-solid-text-tertiary">
              No pairings yet
            </span>
          )}
        </div>
      </div>

      {/* Bottom Buttons */}
      <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
        <Link href="/dashboard/blueprint/assess?restart=1">
          <Button variant="outline" size="lg">
            Retake Assessment
          </Button>
        </Link>
        <Link href="/dashboard">
          <Button variant="ghost" size="lg">
            Back to Dashboard
          </Button>
        </Link>
      </div>
    </section>
  );
}
