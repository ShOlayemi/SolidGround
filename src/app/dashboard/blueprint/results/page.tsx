// ──────────────────────────────────────────────────────────────
// SolidGround AI — Blueprint Results Page
// ──────────────────────────────────────────────────────────────

import { redirect } from "next/navigation";
import Link from "next/link";
import { getResults } from "@/lib/scoring/actions";
import { getMyPairings } from "@/lib/pairings/actions";
import { getAIInsights } from "@/lib/ai/actions";
import { getNPSEligibility } from "@/lib/feedback/actions";
import { ResultsView } from "@/components/assessment/ResultsView";
import { NPSSurveyLazy } from "@/components/feedback/NPSSurveyLazy";
import { Button } from "@/components/ui/Button";
import type { AIInsights, RelationshipType } from "@/types";
import { createClient } from "@/lib/supabase/server";
import { loadBlueprintProfile } from "@/lib/scoring/load-profile";
import { getMyMatchPriorities } from "@/lib/pairings/priority-actions";
import { checkAccess } from "@/lib/billing/middleware";

interface ResultsPageProps {
  searchParams: Promise<{ sessionId?: string }>;
}

import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Your Blueprint Results",
  description: "Your Compatibility Blueprint™ results and AI insights.",
};
export default async function ResultsPage({ searchParams }: ResultsPageProps) {
  const params = await searchParams;
  const sessionId = params.sessionId;

  if (!sessionId) {
    return (
      <div className="max-w-[640px] mx-auto py-20 px-4 text-center">
        <h1 className="text-[24px] font-semibold text-solid-text mb-3">
          No session specified
        </h1>
        <p className="text-[15px] text-solid-text-secondary mb-6">
          Please access your results from the Blueprint page.
        </p>
        <Link href="/dashboard/blueprint">
          <Button variant="filled" size="md">
            ← Back to Blueprint
          </Button>
        </Link>
      </div>
    );
  }

  const result = await getResults(sessionId);

  if (!result.success) {
    // Auth error → redirect to login
    if (result.error === "Not authenticated.") {
      redirect("/login");
    }

    return (
      <div className="max-w-[640px] mx-auto py-20 px-4 text-center">
        <h1 className="text-[24px] font-semibold text-solid-text mb-3">
          {result.error === "Results not available. Complete the assessment first."
            ? "Complete the assessment first"
            : "Results unavailable"}
        </h1>
        <p className="text-[15px] text-solid-text-secondary mb-6">
          {result.error === "Results not available. Complete the assessment first."
            ? "You need to complete the Compatibility Blueprint assessment before viewing your results."
            : result.error ?? "Something went wrong loading your results."}
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link href="/dashboard/blueprint">
            <Button variant="filled" size="md">
              Go to Blueprint
            </Button>
          </Link>
          <Link href="/dashboard">
            <Button variant="ghost" size="md">
              Back to Dashboard
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  // Version 2 Blueprint from the answers; the stored scores are kept for the mobile app.
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const profile = await loadBlueprintProfile(supabase, sessionId, user.id);
  if (!profile) {
    return (
      <div className="max-w-[640px] mx-auto py-20 px-4 text-center">
        <h1 className="text-[24px] font-semibold text-solid-text mb-3">Results unavailable</h1>
        <p className="text-[15px] text-solid-text-secondary mb-6">Something went wrong loading your results.</p>
        <Link href="/dashboard/blueprint"><Button variant="filled" size="md">Go to Blueprint</Button></Link>
      </div>
    );
  }
  const mode: RelationshipType = profile.mode;

  // Success — fetch pairings & AI insights in parallel
  const access = await checkAccess("aiInsightCount");
  const [pairingsResult, insightsResult, prioritiesResult] = await Promise.all([
    getMyPairings(),
    access.allowed ? getAIInsights(sessionId) : Promise.resolve({ success: false as const }),
    getMyMatchPriorities(),
  ]);

  // ResultsView is a client component and only checks that a match exists, so
  // keep partners' category scores out of the browser payload.
  const pairings = (pairingsResult.success ? (pairingsResult.pairings ?? []) : []).map((p) => ({
    ...p,
    alignment_results: p.alignment_results && { overallAlignment: null, categoryAlignments: [], createdAt: "" },
  }));
  const insights: AIInsights | null =
    insightsResult.success && insightsResult.insights
      ? insightsResult.insights
      : null;

  // NPS survey — prompted once, right after assessment completion
  const npsEligibility = await getNPSEligibility(user.id);
  const npsSurvey =
    npsEligibility?.success && npsEligibility.eligible ? (
      <div className="mx-auto mt-10 w-full max-w-[760px] px-4 pb-8">
        <NPSSurveyLazy
          userId={user.id}
          eligible={true}
          source="assessment"
        />
      </div>
    ) : null;

  return (
    <>
      <ResultsView profile={profile} priorities={prioritiesResult.categories} sessionId={sessionId} pairings={pairings} insights={insights} canGenerate={access.allowed} mode={mode} />
      {npsSurvey}
    </>
  );
}