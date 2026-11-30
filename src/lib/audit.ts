import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Write an audit_logs row. Never throws: a logging failure must not break the
 * action being logged. Supabase returns errors instead of throwing them, so the
 * result has to be checked or rejected rows vanish silently.
 */
export async function auditLog(
  supabase: SupabaseClient,
  userId: string,
  action: string,
  resource: string,
  resourceId: string,
  details: Record<string, unknown>,
): Promise<void> {
  try {
    const { error } = await supabase.from("audit_logs").insert({
      user_id: userId,
      action,
      resource,
      resource_id: resourceId,
      details,
    });
    if (error) console.error(`Audit log error (${action}):`, error.message);
  } catch (err) {
    console.error(`Audit log error (${action}):`, err);
  }
}
