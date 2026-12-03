import Link from "next/link";
import { getDashboardData } from "@/lib/dashboard/actions";
import { ChartContainer } from "@/components/dashboard/ChartContainer";
import { CategoryBar } from "@/components/dashboard/CategoryBar";
import { partnerLabel } from "@/lib/mode";
import type { RelationshipType } from "@/types";
import { STRENGTH_AT, STRUGGLE_AT } from "@/lib/scoring/profile";

import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Charts",
  description: "Visual breakdown of your relationship skills.",
};

export default async function ChartsPage() {
  let blueprint: Awaited<ReturnType<typeof getDashboardData>>["blueprint"] = null;
  let error = false;
  let mode: RelationshipType | undefined = undefined;

  try {
    const data = await getDashboardData();
    blueprint = data.blueprint;
    mode = data.completedSession?.mode ?? data.activeSession?.mode;
  } catch {
    error = true;
  }

  const pLabel = partnerLabel(mode);

  if (error || !blueprint) {
    return <Empty error={error} />;
  }

  const skills = [...blueprint.skills.items].sort((a, b) => b.health - a.health || a.label.localeCompare(b.label));
  const high = skills.filter((s) => s.health >= STRENGTH_AT).length;
  const low = skills.filter((s) => s.health <= STRUGGLE_AT).length;
  const mid = skills.length - high - low;
  const total = skills.length || 1;

  return (
    <div className="max-w-[1200px]">
      <header className="mb-8">
        <h1 className="text-3xl font-semibold tracking-tight text-text-primary">
          Charts
        </h1>
        <p className="mt-2 text-text-secondary">
          Your relationship skills. Preferences aren&apos;t scored, so they aren&apos;t charted.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartContainer
          title="Relationship Skills"
          description="How healthy each habit is, from your answers."
        >
          <div className="space-y-5">
            {skills.map((s) => (
              <CategoryBar key={s.questionId} label={s.label} score={s.health} />
            ))}
          </div>
        </ChartContainer>

        <div className="space-y-6">
          <ChartContainer
            title="Skills Breakdown"
            description="Skills grouped by how you answered."
          >
            <div className="space-y-4">
              <div className="flex h-4 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="bg-success-600"
                  style={{ width: `${(high / total) * 100}%` }}
                />
                <div
                  className="bg-warning-600"
                  style={{ width: `${(mid / total) * 100}%` }}
                />
                <div
                  className="bg-danger-600"
                  style={{ width: `${(low / total) * 100}%` }}
                />
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs text-text-secondary">
                <span>Strengths · {high}</span>
                <span>In between · {mid}</span>
                <span>To work on · {low}</span>
              </div>
            </div>
          </ChartContainer>

          <ChartContainer
            title="Comparison Readiness"
            description={`Pair with a ${pLabel} to see comparison charts.`}
          >
            <Link
              href="/dashboard/pairings"
              className="inline-block text-sm font-medium text-accent-600"
            >
              Invite a {pLabel} &rarr;
            </Link>
          </ChartContainer>
        </div>
      </div>
    </div>
  );
}

function Empty({ error = false }: { error?: boolean }) {
  return (
    <div className="rounded-xl border border-dashed border-card-border bg-card-bg p-12 text-center">
      <h1 className="text-2xl font-semibold text-text-primary">
        {error
          ? "Unable to load charts"
          : "Complete your Blueprint to explore charts"}
      </h1>
      <p className="mt-2 text-text-secondary">
        {error
          ? "Please try again in a moment."
          : "Visual insights will appear after your assessment."}
      </p>
      <Link
        href={error ? "/dashboard/charts" : "/dashboard/blueprint"}
        className="mt-6 inline-block text-sm font-medium text-accent-600"
      >
        {error ? "Try again →" : "Start Blueprint →"}
      </Link>
    </div>
  );
}
