// ──────────────────────────────────────────────────────────────
// SolidGround AI — Blueprint (version 2) sections
// ──────────────────────────────────────────────────────────────
// Only relationship skills get a score. Preferences are shown as a profile
// with no right or wrong answers.
// ──────────────────────────────────────────────────────────────

import type { BlueprintProfile, SkillItem } from "@/lib/scoring/profile";
import { partnerLabel } from "@/lib/mode";
import { ScoreRing } from "./ScoreRing";

const PREVIEW_LEANINGS = 4;

export function SkillsSummary({ profile, size = "lg" }: { profile: BlueprintProfile; size?: "md" | "lg" }) {
  const { score, answered, total } = profile.skills;
  return (
    <div className="flex flex-col items-center text-center">
      {score === null ? (
        <p className="max-w-sm text-[15px] text-solid-text-secondary">
          Answer more of the relationship skills questions to see this score.
        </p>
      ) : (
        <ScoreRing score={score} size={size} label="skills" />
      )}
      <h2 className="mt-4 text-[18px] font-semibold text-solid-text">Relationship Skills</h2>
      <p className="mt-1 max-w-md text-[14px] text-solid-text-secondary">
        Based on {answered} of {total} questions about how you communicate and handle conflict. Your preferences
        aren&apos;t scored: there are no right answers to them.
      </p>
    </div>
  );
}

function SkillList({ title, description, items, tone }: { title: string; description: string; items: SkillItem[]; tone: "strength" | "growth" }) {
  if (items.length === 0) return null;
  return (
    <div className="rounded-xl border border-solid-border bg-solid-surface p-6">
      <h3 className="text-[16px] font-semibold text-solid-text">{title}</h3>
      <p className="mt-1 text-[13px] text-solid-text-secondary">{description}</p>
      <ul className="mt-4 space-y-2">
        {items.map((item) => (
          <li key={item.questionId} className="flex items-start gap-2 text-[14px] text-solid-text">
            <span aria-hidden className={tone === "strength" ? "text-[var(--color-score-strong)]" : "text-[var(--color-score-developing)]"}>
              {tone === "strength" ? "✓" : "→"}
            </span>
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SkillLists({ profile }: { profile: BlueprintProfile }) {
  const { strengths, growth } = profile.skills;
  if (strengths.length === 0 && growth.length === 0) return null;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <SkillList title="Your strengths" description="Habits that help relationships through hard moments." items={strengths} tone="strength" />
      <SkillList
        title="Skills to work on"
        description="Growth isn't a weakness. These are worth practising."
        items={growth}
        tone="growth"
      />
    </div>
  );
}

export function MustHavesList({ profile }: { profile: BlueprintProfile }) {
  if (profile.mustHaves.length === 0) return null;
  const person = partnerLabel(profile.mode);
  return (
    <div className="rounded-xl border border-solid-border bg-solid-surface p-6">
      <h3 className="text-[16px] font-semibold text-solid-text">Your must-haves</h3>
      <p className="mt-1 text-[13px] text-solid-text-secondary">
        Things that matter a lot to you. They aren&apos;t good or bad; they&apos;re worth talking about early with a {person}.
      </p>
      <ul className="mt-4 space-y-2">
        {profile.mustHaves.map((m) => (
          <li key={m.id} className="text-[14px] text-solid-text">• {m.text}</li>
        ))}
      </ul>
    </div>
  );
}

export function PreferenceProfile({ profile }: { profile: BlueprintProfile }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {profile.categories.map((c) => {
        const leanings = [...c.leanings].sort((a, b) => Number(b.strong) - Number(a.strong));
        const shown = leanings.slice(0, PREVIEW_LEANINGS);
        const more = leanings.slice(PREVIEW_LEANINGS);
        return (
          <div key={c.category} className="rounded-xl border border-solid-border bg-solid-surface p-5">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-[15px] font-semibold text-solid-text">{c.label}</h3>
              <span className="text-[12px] text-solid-text-tertiary">{c.answered}/{c.total} answered</span>
            </div>
            {leanings.length === 0 ? (
              <p className="mt-3 text-[13px] text-solid-text-secondary">No strong leanings here; you sit in the middle.</p>
            ) : (
              <>
                <LeaningList items={shown} />
                {more.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[13px] font-medium text-solid-accent">Show {more.length} more</summary>
                    <LeaningList items={more} />
                  </details>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function LeaningList({ items }: { items: BlueprintProfile["categories"][number]["leanings"] }) {
  return (
    <ul className="mt-3 space-y-2">
      {items.map((l) => (
        <li key={l.questionId} className="text-[13px] leading-relaxed text-solid-text-secondary">
          <span className="font-medium text-solid-text">{l.answer}:</span> {l.text}
        </li>
      ))}
    </ul>
  );
}
