"use server";

import { createClient, createServiceClient } from "@/lib/supabase/server";
import { sendRequest, respondToRequest } from "./requests";
import type { RelationshipType } from "@/types";

type Result<T> = { success: boolean; error?: string } & T;
export type ConnectionRequest = { id: string; from_user_id: string; to_user_id: string; status: "pending" | "accepted" | "declined"; created_at: string; updated_at: string; from_name?: string; to_name?: string };

async function auth() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user ? { supabase, userId: user.id } : null;
}

export type DiscoverUser = { id: string; display_name: string; full_name: string; relationship_status: string | null; gender: "male" | "female" | "other" | null; age: number | null; avatar_url: string | null; bio: string | null; hasPending: boolean; incomingPending: boolean };
export async function discoverUsers(query = "", page = 0): Promise<Result<{ users: DiscoverUser[]; hasMore: boolean }>> {
  const a = await auth(); if (!a) return { success: false, users: [], hasMore: false, error: "Not authenticated." };
  const service = await createServiceClient();
  const { data: completed } = await service.from("blueprint_results").select("user_id");
  const ids = [...new Set((completed ?? []).map((x) => x.user_id).filter((id) => id !== a.userId))];
  if (!ids.length) return { success: true, users: [], hasMore: false };
  const { data: pairings } = await service.from("pairings").select("inviter_user_id,invitee_user_id").or(`inviter_user_id.eq.${a.userId},invitee_user_id.eq.${a.userId}`);
  const paired = new Set((pairings ?? []).flatMap((p) => [p.inviter_user_id, p.invitee_user_id]).filter(Boolean));
  const eligible = ids.filter((id) => !paired.has(id));
  const { data: profiles } = await service.from("profiles").select("id,display_name,full_name,relationship_status,gender,age,avatar_url,bio").in("id", eligible).eq("discoverable", true);
  const { data: requests } = await service.from("connection_requests").select("from_user_id,to_user_id").eq("status", "pending").or(`from_user_id.eq.${a.userId},to_user_id.eq.${a.userId}`);
  const reqs = requests ?? [];
  const term = query.trim().toLowerCase();
  const filtered = (profiles ?? []).filter((p) => !term || [p.display_name, p.full_name].some((v) => (v ?? "").toLowerCase().includes(term))).sort((x, y) => (x.display_name ?? x.full_name).localeCompare(y.display_name ?? y.full_name));
  // Hide blocked users in either direction; fail closed if the check errors.
  const { data: blocks, error: blocksError } = await service.from("blocked_users").select("blocker_user_id,blocked_user_id").or(`blocker_user_id.eq.${a.userId},blocked_user_id.eq.${a.userId}`);
  if (blocksError) return { success: false, users: [], hasMore: false, error: "Failed to load users." };
  const blocked = new Set((blocks ?? []).flatMap((b) => [b.blocker_user_id, b.blocked_user_id]));
  const visible = filtered.filter((p) => !blocked.has(p.id));
  const start = page * 20; const slice = visible.slice(start, start + 20);
  return { success: true, users: slice.map((p) => { const outgoing = reqs.some((r) => r.from_user_id === a.userId && r.to_user_id === p.id); return { ...p, display_name: p.display_name ?? p.full_name, hasPending: outgoing, incomingPending: reqs.some((r) => r.from_user_id === p.id && r.to_user_id === a.userId) }; }), hasMore: start + 20 < visible.length };
}

export async function sendConnectionRequest(toUserId: string, relationshipType: RelationshipType = "romantic"): Promise<Result<{}>> {
  const a = await auth(); if (!a) return { success: false, error: "Not authenticated." };
  // Shared with POST /api/discover/requests (./requests.ts).
  const result = await sendRequest(await createServiceClient(), a.userId, toUserId, relationshipType === "platonic" ? "platonic" : "romantic");
  return result.ok ? { success: true } : { success: false, error: result.error };
}

export async function getConnectionRequests(): Promise<Result<{ incoming: ConnectionRequest[]; outgoing: ConnectionRequest[]; unreadCount: number }>> {
  const a = await auth(); if (!a) return { success: false, incoming: [], outgoing: [], unreadCount: 0, error: "Not authenticated." };
  const service = await createServiceClient();
  const { data, error } = await service.from("connection_requests").select("id,from_user_id,to_user_id,status,created_at,updated_at").or(`from_user_id.eq.${a.userId},to_user_id.eq.${a.userId}`).order("created_at", { ascending: false });
  if (error) return { success: false, incoming: [], outgoing: [], unreadCount: 0, error: error.message };
  const rows = data ?? []; const ids = [...new Set(rows.flatMap((r) => [r.from_user_id, r.to_user_id]))]; const { data: profiles } = await service.from("profiles").select("id,display_name,full_name").in("id", ids); const names = new Map((profiles ?? []).map((p) => [p.id, p.display_name ?? p.full_name]));
  const decorate = (r: typeof rows[number]) => ({ ...r, from_name: names.get(r.from_user_id), to_name: names.get(r.to_user_id) });
  return { success: true, incoming: rows.filter((r) => r.to_user_id === a.userId && r.status === "pending").map(decorate), outgoing: rows.filter((r) => r.from_user_id === a.userId && r.status === "pending").map(decorate), unreadCount: rows.filter((r) => r.to_user_id === a.userId && r.status === "pending").length };
}

export async function respondToConnectionRequest(requestId: string, accept: boolean): Promise<Result<{ pairingId?: string }>> {
  const a = await auth(); if (!a) return { success: false, error: "Not authenticated." };
  // Shared with POST /api/discover/requests/respond (./requests.ts).
  const result = await respondToRequest(await createServiceClient(), a.userId, requestId, accept);
  return result.ok ? { success: true, ...(result.pairingId ? { pairingId: result.pairingId } : {}) } : { success: false, error: result.error };
}

export async function cancelConnectionRequest(requestId: string): Promise<Result<{}>> { const a = await auth(); if (!a) return { success: false, error: "Not authenticated." }; const { error } = await a.supabase.from("connection_requests").delete().eq("id", requestId).eq("from_user_id", a.userId); return error ? { success: false, error: error.message } : { success: true }; }
