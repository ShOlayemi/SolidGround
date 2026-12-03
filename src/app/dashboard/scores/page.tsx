import Link from "next/link";
import { getDashboardData } from "@/lib/dashboard/actions";
import { getMyMatchPriorities } from "@/lib/pairings/priority-actions";
import { DownloadPdfButton } from "@/components/dashboard/DownloadPdfButton";
import { MustHavesList, SkillLists, SkillsSummary } from "@/components/assessment/BlueprintProfileSections";
import { MatchPrioritiesPicker } from "@/components/assessment/MatchPrioritiesPicker";

import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Scores",
  description: "Your relationship skills, strengths and must-haves.",
};
export default async function ScoresPage() {
  let data: [Awaited<ReturnType<typeof getDashboardData>>, Awaited<ReturnType<typeof getMyMatchPriorities>>];
  try {
    data = await Promise.all([getDashboardData(), getMyMatchPriorities()]);
  } catch {
    return <Empty error />;
  }
  const [{ blueprint, completedSession }, priorities] = data;
  if (!blueprint) return <Empty />;
  return (
      <div className="max-w-[1200px]">
        <header className="mb-8">
          <h1 className="text-3xl font-semibold tracking-tight text-text-primary">Scores</h1>
          <p className="mt-2 text-text-secondary">Your relationship skills, and what matters most to you.</p>
        </header>
        <section className="rounded-xl border border-card-border bg-card-bg p-8">
          <SkillsSummary profile={blueprint} />
          <div className="mt-6 flex justify-center gap-4">
            <DownloadPdfButton endpoint="/api/reports/blueprint" />
            {completedSession && (
              <Link href={`/dashboard/blueprint/results?sessionId=${completedSession.id}`} className="self-center text-sm font-medium text-accent-600">
                See your full Blueprint →
              </Link>
            )}
          </div>
        </section>
        <section className="mt-10 space-y-4">
          <SkillLists profile={blueprint} />
          <MustHavesList profile={blueprint} />
          <MatchPrioritiesPicker initial={priorities.categories} mode={blueprint.mode} />
        </section>
      </div>
  );
}
function Empty({ error = false }: { error?: boolean }) { return <div className="rounded-xl border border-dashed border-card-border bg-card-bg p-12 text-center"><h1 className="text-2xl font-semibold text-text-primary">{error ? "Unable to load scores" : "Complete your Blueprint to see your scores"}</h1><p className="mt-2 text-text-secondary">{error ? "Please try again in a moment." : "Your relationship skills will appear here after you finish."}</p><Link href={error ? "/dashboard/scores" : "/dashboard/blueprint"} className="mt-6 inline-block text-sm font-medium text-accent-600">{error ? "Try again →" : "Start Blueprint →"}</Link></div>; }
