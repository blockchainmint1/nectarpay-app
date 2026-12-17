// Store team access: owners invite people (accounting, managers) to a store
// with a limited access level. Everything here is owner-gated except
// invite preview/acceptance, which is scoped to a single-use token.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { INVITE_EMAIL_FAILED_MESSAGE, escHtml, inviteQuotaRefusal, inviteStoreListHtml } from "@/lib/store-invite-email";

export type StoreRole = "viewer" | "manager" | "admin";

export const ROLE_LABEL: Record<StoreRole, string> = {
  viewer: "View only",
  manager: "Manager",
  admin: "Full access",
};

export const ROLE_BLURB: Record<StoreRole, string> = {
  viewer: "Sees payments, transactions and reports. Can't change anything.",
  manager:
    "Everything view-only can do, plus create payment requests, run terminals and see wallet balances.",
  admin: "Everything a manager can do, plus wallet settings and API keys.",
};

const APP_ORIGIN = "https://app.nectar-pay.com";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type AuthedContext = { userId: string; supabase: { rpc: (fn: string, args?: Record<string, unknown>) => unknown } };

/**
 * Team changes are written with the service role, so the restrictive
 * mfa_ok() row rule never runs: check it here. Users who turned on 2-step
 * login must have passed it this session before granting store access.
 */
async function assertMfa(context: AuthedContext) {
  const { data, error } = (await context.supabase.rpc("mfa_ok", {})) as { data: unknown; error: { message: string } | null };
  if (error) throw new Error(error.message);
  if (data !== true) throw new Error("Finish your 2-step login (authenticator code) first, then try again.");
}

/** Throws unless the caller owns the store and has passed 2-step login (when enabled). */
async function assertOwner(context: AuthedContext, storeId: string) {
  const userId = context.userId;
  await assertMfa(context);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("stores")
    .select("id, name, owner_id")
    .eq("id", storeId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.owner_id !== userId) throw new Error("Store not found or not yours.");
  return data;
}

/** Stores the caller owns — team management is owner-only. */
export const listOwnedStores = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("stores")
      .select("id, name, deactivated_at, owner_id")
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? [])
      .filter((s) => s.owner_id === context.userId && !s.deactivated_at)
      .map((s) => ({ id: s.id, name: s.name }));
  });

export const listStoreTeam = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ store_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertOwner(context as unknown as AuthedContext, data.store_id);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [membersRes, invitesRes] = await Promise.all([
      supabaseAdmin
        .from("store_members")
        .select("id, user_id, role, created_at")
        .eq("store_id", data.store_id)
        .is("revoked_at", null)
        .order("created_at", { ascending: true }),
      supabaseAdmin
        .from("store_invites")
        .select("id, email, role, expires_at, accepted_at, created_at")
        .eq("store_id", data.store_id)
        .is("accepted_at", null)
        .order("created_at", { ascending: false }),
    ]);
    if (membersRes.error) throw new Error(membersRes.error.message);

    const ids = (membersRes.data ?? []).map((m) => m.user_id);
    const profiles = ids.length
      ? await supabaseAdmin.from("profiles").select("user_id, email, full_name").in("user_id", ids)
      : { data: [] as { user_id: string; email: string | null; full_name: string | null }[] };
    const pMap = new Map((profiles.data ?? []).map((p) => [p.user_id, p]));

    const now = Date.now();
    return {
      members: (membersRes.data ?? []).map((m) => ({
        id: m.id,
        user_id: m.user_id,
        role: m.role as StoreRole,
        email: pMap.get(m.user_id)?.email ?? null,
        name: pMap.get(m.user_id)?.full_name ?? null,
        created_at: m.created_at,
      })),
      invites: (invitesRes.data ?? []).map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role as StoreRole,
        expires_at: i.expires_at,
        expired: new Date(i.expires_at).getTime() < now,
      })),
    };
  });

/**
 * Checks today's invitation limits (per sender and per store) in one atomic
 * database step. Throws before anything is written or sent when over a limit,
 * so existing invitations are never touched by a refused request.
 */
async function assertInviteQuota(inviterId: string, storeIds: string[]) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("store_invite_quota_hit", {
    _inviter: inviterId,
    _store_ids: storeIds,
  });
  if (error) {
    console.error("[store-invite] quota check failed:", error.message);
    throw new Error("Couldn't check today's invitation limit. Nothing was changed; try again.");
  }
  const refusal = inviteQuotaRefusal(Array.isArray(data) ? data[0] : data);
  if (refusal) throw new Error(refusal);
}

/** Replaces any open invite for this address on these stores with one new invite per store, in one insert. */
async function writeInvites(args: {
  storeIds: string[];
  email: string;
  role: StoreRole;
  tokenHash: string;
  invitedBy: string;
  expiresAt: string;
}) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("store_invites").insert(
    args.storeIds.map((storeId) => ({
      store_id: storeId,
      email: args.email,
      role: args.role,
      token_hash: args.tokenHash,
      invited_by: args.invitedBy,
      expires_at: args.expiresAt,
    })),
  );
  if (error) throw new Error(error.message);
  // Only after the new invite exists: drop older open invites for the same address.
  const { error: cleanupErr } = await supabaseAdmin
    .from("store_invites")
    .delete()
    .in("store_id", args.storeIds)
    .eq("email", args.email)
    .is("accepted_at", null)
    .neq("token_hash", args.tokenHash);
  if (cleanupErr) console.error("[store-invite] old invite cleanup failed:", cleanupErr.message);
}

export const inviteStoreUser = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        store_id: z.string().uuid(),
        email: z.string().email().max(255),
        role: z.enum(["viewer", "manager", "admin"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const store = await assertOwner(context as unknown as AuthedContext, data.store_id);
    const email = data.email.trim().toLowerCase();
    await assertInviteQuota(context.userId, [data.store_id]);

    const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + 14 * 86_400_000).toISOString();
    await writeInvites({ storeIds: [data.store_id], email, role: data.role, tokenHash, invitedBy: context.userId, expiresAt });

    const link = `${APP_ORIGIN}/invite/${token}`;
    const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
    const sent = await enqueueAppEmail({
      to: email,
      label: "store_invite",
      subject: `You've been invited to ${store.name} on Nectar-Pay`,
      html: `<p>You've been given <strong>${ROLE_LABEL[data.role]}</strong> access to <strong>${escHtml(store.name)}</strong> on Nectar-Pay.</p>
<p><a href="${link}">Accept your invitation</a></p>
<p>${ROLE_BLURB[data.role]}</p>
<p>This link expires in 14 days. If you weren't expecting it, ignore this email.</p>`,
      text: `You've been given ${ROLE_LABEL[data.role]} access to ${store.name} on Nectar-Pay.\n\nAccept: ${link}\n\nThis link expires in 14 days.`,
    });
    if (!sent.ok) throw new Error(INVITE_EMAIL_FAILED_MESSAGE);

    return { ok: true, link };
  });

/**
 * Invite one person to several stores at once (or all of them).
 * One shared token across every store row => ONE email, one click to accept all.
 */
export const inviteStoreUserMulti = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        store_ids: z.array(z.string().uuid()).min(1).max(200),
        email: z.string().email().max(255),
        role: z.enum(["viewer", "manager", "admin"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const { enqueueAppEmail } = await import("@/lib/email/enqueue.server");
    const email = data.email.trim().toLowerCase();
    const storeIds = Array.from(new Set(data.store_ids));

    // Ownership of every store, then the daily limits, all before anything is written.
    const names: string[] = [];
    for (const storeId of storeIds) {
      const store = await assertOwner(context as unknown as AuthedContext, storeId);
      names.push(store.name);
    }
    await assertInviteQuota(context.userId, storeIds);

    const token = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "");
    const tokenHash = await sha256Hex(token);
    const expiresAt = new Date(Date.now() + 14 * 86_400_000).toISOString();
    await writeInvites({ storeIds, email, role: data.role, tokenHash, invitedBy: context.userId, expiresAt });

    const link = `${APP_ORIGIN}/invite/${token}`;
    const storeLabel =
      names.length === 1 ? names[0] : `${names.length} stores`;
    const list = inviteStoreListHtml(names);

    const sent = await enqueueAppEmail({
      to: email,
      label: "store_invite",
      subject: `You've been invited to ${storeLabel} on Nectar-Pay`,
      html: `<p>You've been given <strong>${ROLE_LABEL[data.role]}</strong> access on Nectar-Pay to:</p>
<ul>${list}</ul>
<p><a href="${link}">Accept your invitation</a></p>
<p>${ROLE_BLURB[data.role]}</p>
<p>One click accepts all of them. This link expires in 14 days. If you weren't expecting it, ignore this email.</p>`,
      text: `You've been given ${ROLE_LABEL[data.role]} access on Nectar-Pay to:\n${names.map((n) => `- ${n}`).join("\n")}\n\nAccept (all at once): ${link}\n\nThis link expires in 14 days.`,
    });
    if (!sent.ok) throw new Error(INVITE_EMAIL_FAILED_MESSAGE);

    return { ok: true, stores: names, link };
  });

/** Everyone with access to any store the caller owns, grouped by person. */
export const listAllStoreTeams = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: stores, error: storesErr } = await supabaseAdmin
      .from("stores")
      .select("id, name")
      .eq("owner_id", context.userId)
      .is("deactivated_at", null)
      .order("created_at", { ascending: true });
    if (storesErr) throw new Error(storesErr.message);

    const storeList = (stores ?? []).map((s) => ({ id: s.id, name: s.name }));
    const storeIds = storeList.map((s) => s.id);
    const nameOf = new Map(storeList.map((s) => [s.id, s.name]));
    if (!storeIds.length) return { stores: storeList, people: [], invites: [] };

    const [membersRes, invitesRes] = await Promise.all([
      supabaseAdmin
        .from("store_members")
        .select("id, user_id, store_id, role, created_at")
        .in("store_id", storeIds)
        .is("revoked_at", null),
      supabaseAdmin
        .from("store_invites")
        .select("id, email, role, store_id, expires_at, token_hash")
        .in("store_id", storeIds)
        .is("accepted_at", null),
    ]);
    if (membersRes.error) throw new Error(membersRes.error.message);

    const ids = Array.from(new Set((membersRes.data ?? []).map((m) => m.user_id)));
    const profiles = ids.length
      ? await supabaseAdmin.from("profiles").select("user_id, email, full_name").in("user_id", ids)
      : { data: [] as { user_id: string; email: string | null; full_name: string | null }[] };
    const pMap = new Map((profiles.data ?? []).map((p) => [p.user_id, p]));

    const byUser = new Map<
      string,
      {
        user_id: string;
        email: string | null;
        name: string | null;
        access: { member_id: string; store_id: string; store_name: string; role: StoreRole }[];
      }
    >();
    for (const m of membersRes.data ?? []) {
      const entry =
        byUser.get(m.user_id) ??
        {
          user_id: m.user_id,
          email: pMap.get(m.user_id)?.email ?? null,
          name: pMap.get(m.user_id)?.full_name ?? null,
          access: [],
        };
      entry.access.push({
        member_id: m.id,
        store_id: m.store_id,
        store_name: nameOf.get(m.store_id) ?? "Store",
        role: m.role as StoreRole,
      });
      byUser.set(m.user_id, entry);
    }

    const now = Date.now();
    return {
      stores: storeList,
      people: Array.from(byUser.values()),
      // One invitation can cover several stores (shared token) — group it so the
      // owner sees a single pending line, not one per store.
      invites: Array.from(
        (invitesRes.data ?? [])
          .reduce(
            (acc, i) => {
              const key = i.token_hash;
              const entry = acc.get(key) ?? {
                group_id: key,
                email: i.email,
                role: i.role as StoreRole,
                store_names: [] as string[],
                expired: new Date(i.expires_at).getTime() < now,
              };
              entry.store_names.push(nameOf.get(i.store_id) ?? "Store");
              acc.set(key, entry);
              return acc;
            },
            new Map<
              string,
              {
                group_id: string;
                email: string;
                role: StoreRole;
                store_names: string[];
                expired: boolean;
              }
            >(),
          )
          .values(),
      ),
    };
  });

export const updateStoreMemberRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        store_id: z.string().uuid(),
        member_id: z.string().uuid(),
        role: z.enum(["viewer", "manager", "admin"]),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertOwner(context as unknown as AuthedContext, data.store_id);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("store_members")
      .update({ role: data.role })
      .eq("id", data.member_id)
      .eq("store_id", data.store_id)
      .is("revoked_at", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const removeStoreMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ store_id: z.string().uuid(), member_id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertOwner(context as unknown as AuthedContext, data.store_id);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Access ends now; the row stays as a record of who had access and who removed it.
    const { error } = await supabaseAdmin
      .from("store_members")
      .update({ revoked_at: new Date().toISOString(), revoked_by: context.userId })
      .eq("id", data.member_id)
      .eq("store_id", data.store_id)
      .is("revoked_at", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const revokeStoreInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ store_id: z.string().uuid(), invite_id: z.string().uuid() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertOwner(context as unknown as AuthedContext, data.store_id);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("store_invites")
      .delete()
      .eq("id", data.invite_id)
      .eq("store_id", data.store_id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Cancel one invitation across every store it covers (shared token). */
export const revokeStoreInviteGroup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ group_id: z.string().min(10).max(128) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertMfa(context as unknown as AuthedContext);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: stores, error: storesErr } = await supabaseAdmin
      .from("stores")
      .select("id")
      .eq("owner_id", context.userId);
    if (storesErr) throw new Error(storesErr.message);
    const ids = (stores ?? []).map((s) => s.id);
    if (!ids.length) return { ok: true };
    const { error } = await supabaseAdmin
      .from("store_invites")
      .delete()
      .eq("token_hash", data.group_id)
      .in("store_id", ids);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Public: what does this invite token point at? No sign-in required. */
export const previewStoreInvite = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => z.object({ token: z.string().min(10).max(128) }).parse(d))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const tokenHash = await sha256Hex(data.token);
    const { data: rows } = await supabaseAdmin
      .from("store_invites")
      .select("id, email, role, expires_at, accepted_at, store_id, stores(name)")
      .eq("token_hash", tokenHash);
    const invite = rows?.[0];
    if (!invite) return { valid: false as const, reason: "not_found" as const };
    if (rows!.every((r) => r.accepted_at)) return { valid: false as const, reason: "used" as const };
    if (new Date(invite.expires_at).getTime() < Date.now())
      return { valid: false as const, reason: "expired" as const };
    const names = (rows ?? []).map(
      (r) => (r as unknown as { stores: { name: string } | null }).stores?.name ?? "a store",
    );
    return {
      valid: true as const,
      email: invite.email,
      role: invite.role as StoreRole,
      store_name: names.length === 1 ? names[0]! : `${names.length} stores`,
      store_names: names,
    };
  });

export const acceptStoreInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ token: z.string().min(10).max(128) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertMfa(context as unknown as AuthedContext);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const tokenHash = await sha256Hex(data.token);

    // A single token can cover several stores — accept them all at once.
    const { data: rows } = await supabaseAdmin
      .from("store_invites")
      .select("id, store_id, email, role, expires_at, accepted_at")
      .eq("token_hash", tokenHash);
    const open = (rows ?? []).filter((r) => !r.accepted_at);
    const invite = rows?.[0];
    if (!invite) throw new Error("This invitation link is not valid.");
    if (!open.length) throw new Error("This invitation has already been used.");
    if (new Date(invite.expires_at).getTime() < Date.now())
      throw new Error("This invitation has expired. Ask for a new one.");

    const { data: userRes } = await supabaseAdmin.auth.admin.getUserById(context.userId);
    const userEmail = userRes?.user?.email?.toLowerCase() ?? null;
    if (userEmail && userEmail !== invite.email.toLowerCase()) {
      throw new Error("This invitation was sent to a different email address. Sign in with the address it was sent to.");
    }

    const { error: memberErr } = await supabaseAdmin.from("store_members").upsert(
      open.map((r) => ({
        store_id: r.store_id,
        user_id: context.userId,
        role: r.role,
        // Accepting a fresh invitation is an explicit new grant, so it lifts an earlier revocation.
        revoked_at: null,
        revoked_by: null,
      })),
      { onConflict: "store_id,user_id" },
    );
    if (memberErr) throw new Error(memberErr.message);

    await supabaseAdmin
      .from("store_invites")
      .update({ accepted_at: new Date().toISOString(), accepted_by: context.userId })
      .in(
        "id",
        open.map((r) => r.id),
      );

    return { ok: true, store_id: invite.store_id, stores: open.length };
  });

/** Stores shared with the signed-in user (not owned by them). */
export const listSharedStores = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data, error } = await supabaseAdmin
      .from("store_members")
      .select("role, store_id, stores(name, deactivated_at)")
      .eq("user_id", context.userId)
      .is("revoked_at", null);
    if (error) throw new Error(error.message);
    return (data ?? [])
      .filter((m) => !(m as any).stores?.deactivated_at)
      .map((m) => ({
        store_id: m.store_id,
        role: m.role as StoreRole,
        name: (m as any).stores?.name ?? "Store",
      }));
  });
