// Remove a pairing the user belongs to (web action + POST /api/pairings/disconnect).
// ON DELETE CASCADE removes its messages, report and invitation rows; each
// person's assessment and Blueprint are kept.
import type { SupabaseClient } from "@supabase/supabase-js";
import { auditLog } from "@/lib/audit";
import { pairingIsBlocked } from "./blocked";
import type { PairingResult } from "./accept";

export async function removePairing(service: SupabaseClient, userId: string, pairingId: string): Promise<PairingResult> {
  const { data: pairing, error: readError } = await service
    .from("pairings")
    .select("id, inviter_user_id, invitee_user_id")
    .eq("id", pairingId)
    .single();
  if (readError || !pairing) return { ok: false, status: 404, error: "Pairing not found." };
  if (pairing.inviter_user_id !== userId && pairing.invitee_user_id !== userId) {
    return { ok: false, status: 403, error: "You are not a partner in this pairing." };
  }

  // A block in either direction makes the pairing invisible: same copy as a
  // missing one so the caller cannot learn a block exists. Fail closed.
  try {
    if (await pairingIsBlocked(service, pairing.id)) return { ok: false, status: 404, error: "Pairing not found." };
  } catch (err) {
    console.error("[removePairing] Block check error:", err);
    return { ok: false, status: 500, error: "Failed to disconnect." };
  }

  const { error: deleteError } = await service.from("pairings").delete().eq("id", pairingId);
  if (deleteError) {
    console.error("[removePairing] Delete error:", deleteError.message);
    return { ok: false, status: 500, error: "Failed to disconnect." };
  }
  await auditLog(service, userId, "pairing.disconnect", "pairings", pairingId, {});
  return { ok: true, pairingId };
}
