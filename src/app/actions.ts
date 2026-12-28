"use server";
/** Azioni dell'interfaccia: traducono i moduli in chiamate a src/core. */
import { revalidatePath } from "next/cache";
import { createAccount, updateAccount, type AccountInput } from "../core/accounts";
import { requireBrand } from "../core/access";
import { createBrand, updateBrand } from "../core/brands";
import { AppError } from "../core/errors";
import { markPublished, retryTarget, skipTarget } from "../core/manual";
import { deleteMedia } from "../core/media";
import {
  approvePost, approvePosts, cancelPost, createPost, getPost, previewIssues, requestChanges, submitForReview, updatePost,
  type PostInput,
} from "../core/posts";
import { services } from "../core/services";
import { moveToDay, parseSchedule } from "../core/time";
import { acceptInvite, createInvite, updateUser, type BrandRoleInput } from "../core/users";
import type { Issue } from "../core/validation";
import type { Platform } from "../core/platforms";
import type { PostFormat } from "../core/db/schema";
import { requireCtx } from "./server";

export type ActionState = { ok?: string; error?: string; link?: string };

async function attempt<T>(fn: () => Promise<T>): Promise<{ data: T } | { error: string }> {
  try {
    return { data: await fn() };
  } catch (error) {
    if (error instanceof AppError) return { error: error.message };
    throw error;
  }
}

async function act(message: string, fn: () => Promise<unknown>): Promise<ActionState> {
  const out = await attempt(fn);
  if ("error" in out) return { error: out.error };
  revalidatePath("/", "layout");
  return { ok: message };
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "");

// ---------- post ----------

export type ComposerData = {
  brandId: string; postId?: string; version?: number; title: string; body: string; format: PostFormat;
  date: string; mediaIds: string[]; targets: { accountId: string; body: string | null }[];
};

async function toInput(data: ComposerData): Promise<PostInput> {
  const ctx = await requireCtx();
  const { brand } = await requireBrand(ctx.db, ctx.actor, data.brandId);
  return {
    title: data.title, body: data.body, format: data.format, mediaIds: data.mediaIds, targets: data.targets,
    scheduledAt: data.date ? parseSchedule(data.date, brand.timezone) : null,
  };
}

export async function previewAction(data: ComposerData): Promise<{ issues: Issue[]; error?: string }> {
  const ctx = await requireCtx();
  const out = await attempt(async () => previewIssues(ctx, data.brandId, await toInput(data), data.postId));
  return "error" in out ? { issues: [], error: out.error } : { issues: out.data };
}

export async function savePostAction(data: ComposerData, submit: boolean): Promise<{ postId?: string; version?: number; error?: string }> {
  const ctx = await requireCtx();
  const out = await attempt(async () => {
    const input = await toInput(data);
    const post = data.postId
      ? await updatePost(ctx, data.postId, input, { expectedVersion: data.version })
      : await createPost(ctx, data.brandId, input);
    let error: string | undefined;
    if (submit) {
      const sent = await attempt(() => submitForReview(ctx, post.id));
      if ("error" in sent) error = sent.error;
    }
    return { postId: post.id, version: post.version, error };
  });
  if ("error" in out) return { error: out.error };
  revalidatePath("/", "layout");
  return out.data;
}

export async function postAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  const id = text(form, "postId");
  switch (text(form, "intent")) {
    case "submit": return act("Inviato in revisione.", () => submitForReview(ctx, id));
    case "approve": return act("Approvato.", () => approvePost(ctx, id, Number(text(form, "version"))));
    case "changes": return act("Richiesta inviata.", () => requestChanges(ctx, id, text(form, "note")));
    case "cancel": return act("Post annullato.", () => cancelPost(ctx, id));
    default: return { error: "Azione sconosciuta." };
  }
}

/** Trascinamento sul calendario: stesso orario, altro giorno. */
export async function moveAction(postId: string, day: string): Promise<ActionState> {
  const ctx = await requireCtx();
  return act("Data aggiornata.", async () => {
    const post = await getPost(ctx, postId);
    const { brand } = await requireBrand(ctx.db, ctx.actor, post.brandId);
    const scheduledAt = post.scheduledAt ? moveToDay(post.scheduledAt, day, brand.timezone) : parseSchedule(`${day}T09:00`, brand.timezone);
    await updatePost(ctx, postId, { scheduledAt }, { expectedVersion: post.version });
  });
}

export async function approveManyAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  const items = form.getAll("post").map((value) => {
    const [postId = "", version = ""] = String(value).split(":");
    return { postId, version: Number(version) };
  });
  if (items.length === 0) return { error: "Seleziona almeno un post." };
  const out = await attempt(() => approvePosts(ctx, items));
  if ("error" in out) return { error: out.error };
  revalidatePath("/", "layout");
  const done = out.data.filter((r) => r.ok).length;
  const failed = out.data.filter((r) => !r.ok);
  return {
    ok: done ? `Approvati ${done} post.` : undefined,
    error: failed.length ? `${failed.length} non approvati: ${[...new Set(failed.map((f) => f.error))].join(" · ")}` : undefined,
  };
}

// ---------- invii ----------

export async function targetAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  const id = text(form, "targetId");
  switch (text(form, "intent")) {
    case "published": return act("Segnato come pubblicato.", () => markPublished(ctx, id, text(form, "url")));
    case "skip": return act("Invio saltato.", () => skipTarget(ctx, id, text(form, "reason")));
    case "retry": return act("Rimesso in coda.", () => retryTarget(ctx, id));
    default: return { error: "Azione sconosciuta." };
  }
}

// ---------- media ----------

export async function deleteMediaAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  return act("Media eliminato.", () => deleteMedia(ctx, services().storage, text(form, "mediaId")));
}

// ---------- brand, account, utenti ----------

export async function brandAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  const id = text(form, "brandId");
  const input = {
    name: text(form, "name"), timezone: text(form, "timezone"), color: text(form, "color"), alertChatId: text(form, "alertChatId"),
  };
  return id
    ? act("Brand aggiornato.", () => updateBrand(ctx, id, { ...input, archived: form.get("archived") === "on" }))
    : act("Brand creato.", () => createBrand(ctx, input));
}

export async function accountAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  const key = services().env.credentialsKey;
  const id = text(form, "accountId");
  const token = text(form, "token").trim();
  const expires = text(form, "expiresAt");
  const simulate = text(form, "simulate");
  const input: AccountInput = {
    platform: text(form, "platform") as Platform,
    name: text(form, "name"),
    provider: text(form, "provider") as AccountInput["provider"],
    externalId: text(form, "externalId"),
    token: token ? token : form.get("removeToken") === "on" ? null : undefined,
    expiresAt: expires ? new Date(`${expires}T12:00:00Z`) : null,
    status: form.get("disabled") === "on" ? "disabled" : "active",
    simulate: input_simulate(simulate),
  };
  return id
    ? act("Account aggiornato.", () => updateAccount(ctx, key, id, input))
    : act("Account creato.", () => createAccount(ctx, key, text(form, "brandId"), input));
}

function input_simulate(value: string): AccountInput["simulate"] {
  return value === "permanent" || value === "transient" || value === "timeout" ? value : undefined;
}

const brandRolesFrom = (form: FormData): BrandRoleInput[] =>
  [...form.entries()].flatMap(([key, value]) =>
    key.startsWith("brand:") && (value === "editor" || value === "approver")
      ? [{ brandId: key.slice(6), role: value }] : []);

export async function inviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  const out = await attempt(() => createInvite(ctx, {
    email: text(form, "email"), name: text(form, "name"), role: text(form, "role") === "admin" ? "admin" : "member",
    brandRoles: brandRolesFrom(form),
  }));
  if ("error" in out) return { error: out.error };
  return {
    ok: `Invito creato per ${out.data.email}. Copia il collegamento e mandalo tu: non viene spedito in automatico.`,
    link: `${services().env.appUrl}/invito/${out.data.token}`,
  };
}

export async function userAction(_: ActionState, form: FormData): Promise<ActionState> {
  const ctx = await requireCtx();
  return act("Utente aggiornato.", () => updateUser(ctx, text(form, "userId"), {
    role: text(form, "role") === "admin" ? "admin" : "member",
    disabled: form.get("disabled") === "on",
    brandRoles: brandRolesFrom(form),
  }));
}

export async function acceptInviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  if (text(form, "password") !== text(form, "confirm")) return { error: "Le due password non coincidono." };
  const out = await attempt(() => acceptInvite(services().db, text(form, "token"), text(form, "password")));
  return "error" in out ? { error: out.error } : { ok: out.data.email };
}
