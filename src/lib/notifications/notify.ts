// One way to notify another user, for web actions and mobile routes alike:
// honour their in-app preference, write the notification through the
// service-role RPC (migration 036), then send a best-effort Expo push.
// Never throws: a notification must not break the action that caused it.
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPushForUser } from "./push";

export async function notifyUser(
  service: SupabaseClient,
  userId: string,
  type: string,
  title: string,
  message: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  try {
    const { data: prefs } = await service.from("profiles").select("notification_preferences").eq("id", userId).maybeSingle();
    const inApp = (prefs?.notification_preferences as { in_app?: Record<string, boolean> } | null | undefined)?.in_app;
    if (inApp && inApp[type] === false) return;

    const { error } = await service.rpc("create_notification_for_user", {
      target_user_id: userId,
      notification_type: type,
      notification_title: title,
      notification_message: message,
      notification_data: data,
    });
    if (error) console.error(`[notify] ${type} failed:`, error.message);
    void sendPushForUser(service, userId, { type, title, body: message, data });
  } catch (err) {
    console.error(`[notify] ${type} error:`, err);
  }
}
