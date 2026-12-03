"use server";

import { createClient } from "@/lib/supabase/server";
import type { AssessmentCategory } from "@/types";
import { normalizePriorities } from "./priorities";
import { MAX_PRIORITIES } from "./matching-config";

/** The signed-in user's very important topics. */
export async function getMyMatchPriorities(): Promise<{ success: boolean; categories: AssessmentCategory[]; error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, categories: [], error: "Not authenticated." };

  const { data, error } = await supabase.from("match_priorities").select("categories").eq("user_id", user.id).maybeSingle();
  if (error) {
    console.error("[priorities] read failed:", error.message);
    return { success: false, categories: [], error: "Could not load your priorities." };
  }
  return { success: true, categories: normalizePriorities(data?.categories ?? []) ?? [] };
}

/** Save up to MAX_PRIORITIES topics. Matches use them from their next refresh. */
export async function saveMyMatchPriorities(input: unknown): Promise<{ success: boolean; categories?: AssessmentCategory[]; error?: string }> {
  const categories = normalizePriorities(input);
  if (!categories) return { success: false, error: `Choose up to ${MAX_PRIORITIES} topics.` };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not authenticated." };

  const { error } = await supabase
    .from("match_priorities")
    .upsert({ user_id: user.id, categories, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) {
    console.error("[priorities] save failed:", error.message);
    return { success: false, error: "Could not save your priorities." };
  }
  return { success: true, categories };
}
