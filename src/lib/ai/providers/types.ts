// ──────────────────────────────────────────────────────────────
// SolidGround AI — AI Provider Interface
// ──────────────────────────────────────────────────────────────
// Defines the contract every AI insight provider must implement.
// Providers generate personalized insights from Blueprint results
// and never throw — they return fallback content on any failure.
// ──────────────────────────────────────────────────────────────

import type { BlueprintProfile } from "@/lib/scoring/profile";
import type { AIInsights, RelationshipType } from "@/types";

export interface AIProvider {
  generateInsights(profile: BlueprintProfile, relationshipType?: RelationshipType): Promise<AIInsights>;
}
