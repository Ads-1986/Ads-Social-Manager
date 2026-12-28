import { sql } from "drizzle-orm";
import {
  bigint, boolean, check, doublePrecision, index, integer, jsonb, pgTable,
  primaryKey, text, timestamp, unique, uniqueIndex,
} from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

export * from "./auth-schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = ts("created_at").notNull().defaultNow();
const uid = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());

export const brands = pgTable("brands", {
  id: uid(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  timezone: text("timezone").notNull().default("Europe/Rome"),
  color: text("color").notNull().default("#3b5bdb"),
  /** Chat Telegram facoltativa per gli avvisi della pubblicazione assistita. */
  alertChatId: text("alert_chat_id"),
  archived: boolean("archived").notNull().default(false),
  createdAt,
});

export const brandMembers = pgTable("brand_members", {
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  brandId: text("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
  role: text("role", { enum: ["editor", "approver"] }).notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.brandId] }),
  check("brand_members_role", sql`${t.role} in ('editor','approver')`),
]);

export const invites = pgTable("invites", {
  id: uid(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  role: text("role", { enum: ["admin", "member"] }).notNull(),
  brandRoles: jsonb("brand_roles").$type<{ brandId: string; role: "editor" | "approver" }[]>().notNull().default([]),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt,
});

export const socialAccounts = pgTable("social_accounts", {
  id: uid(),
  brandId: text("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
  platform: text("platform", {
    enum: ["facebook", "instagram", "threads", "youtube", "tiktok", "x", "linkedin", "telegram"],
  }).notNull(),
  name: text("name").notNull(),
  externalId: text("external_id"),
  provider: text("provider", { enum: ["simulated", "telegram", "assisted"] }).notNull().default("simulated"),
  /** AES-256-GCM, mai restituito fuori da core. */
  credentials: text("credentials"),
  options: jsonb("options").$type<{ simulate?: SimulatedOutcome }>().notNull().default({}),
  status: text("status", { enum: ["active", "disabled"] }).notNull().default("active"),
  expiresAt: ts("expires_at"),
  createdAt,
}, (t) => [
  index("social_accounts_brand_idx").on(t.brandId),
  check("social_accounts_provider", sql`${t.provider} in ('simulated','telegram','assisted')`),
]);

export type SimulatedOutcome = "ok" | "permanent" | "transient" | "timeout";

export const media = pgTable("media", {
  id: uid(),
  brandId: text("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
  originalName: text("original_name").notNull(),
  storageKey: text("storage_key").notNull().unique(),
  mime: text("mime").notNull(),
  width: integer("width"),
  height: integer("height"),
  durationSec: doublePrecision("duration_sec"),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  sha256: text("sha256").notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  createdAt,
}, (t) => [index("media_brand_name_idx").on(t.brandId, t.originalName)]);

export const mediaUploads = pgTable("media_uploads", {
  id: uid(),
  brandId: text("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

export const plans = pgTable("plans", {
  id: uid(),
  brandId: text("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  periodStart: text("period_start").notNull(),
  periodEnd: text("period_end").notNull(),
  externalRef: text("external_ref").notNull(),
  createdAt,
}, (t) => [unique("plans_brand_ref").on(t.brandId, t.externalRef)]);

export const POST_STATUSES = [
  "draft", "in_review", "changes_requested", "approved", "publishing",
  "published", "partially_published", "failed", "cancelled",
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const POST_FORMATS = ["post", "carousel", "video", "reel", "story"] as const;
export type PostFormat = (typeof POST_FORMATS)[number];

export const posts = pgTable("posts", {
  id: uid(),
  brandId: text("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
  planId: text("plan_id").references(() => plans.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  format: text("format", { enum: POST_FORMATS }).notNull(),
  scheduledAt: ts("scheduled_at"),
  status: text("status", { enum: POST_STATUSES }).notNull().default("draft"),
  externalRef: text("external_ref"),
  version: integer("version").notNull().default(1),
  approvedVersion: integer("approved_version"),
  approvedBy: text("approved_by").references(() => user.id, { onDelete: "set null" }),
  reviewNote: text("review_note"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  origin: text("origin", { enum: ["ui", "mcp"] }).notNull(),
  createdAt,
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  unique("posts_brand_ref").on(t.brandId, t.externalRef),
  index("posts_brand_date_idx").on(t.brandId, t.scheduledAt),
  index("posts_status_idx").on(t.status),
]);

export const postMedia = pgTable("post_media", {
  postId: text("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  mediaId: text("media_id").notNull().references(() => media.id, { onDelete: "restrict" }),
  position: integer("position").notNull(),
}, (t) => [primaryKey({ columns: [t.postId, t.position] })]);

export const TARGET_STATUSES = [
  "pending", "sending", "awaiting_manual", "published", "failed", "needs_check", "skipped",
] as const;
export type TargetStatus = (typeof TARGET_STATUSES)[number];

export const postTargets = pgTable("post_targets", {
  id: uid(),
  postId: text("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => socialAccounts.id, { onDelete: "restrict" }),
  body: text("body"),
  options: jsonb("options").$type<Record<string, string>>().notNull().default({}),
  status: text("status", { enum: TARGET_STATUSES }).notNull().default("pending"),
  /** Identifica il tentativo in corso: un esito tardivo di un tentativo superato viene ignorato. */
  attemptToken: text("attempt_token"),
  externalId: text("external_id"),
  url: text("url"),
  error: text("error"),
  note: text("note"),
  publishedAt: ts("published_at"),
}, (t) => [
  uniqueIndex("post_targets_post_account").on(t.postId, t.accountId),
  index("post_targets_status_idx").on(t.status),
]);

export const publishJobs = pgTable("publish_jobs", {
  id: uid(),
  targetId: text("target_id").notNull().unique().references(() => postTargets.id, { onDelete: "cascade" }),
  runAt: ts("run_at").notNull(),
  /** Ora da cui si misura il ritardo (regola dei 60 minuti). */
  dueAt: ts("due_at").notNull(),
  attempts: integer("attempts").notNull().default(0),
  lockedBy: text("locked_by"),
  leaseUntil: ts("lease_until"),
}, (t) => [index("publish_jobs_run_idx").on(t.runAt)]);

export const auditLog = pgTable("audit_log", {
  id: uid(),
  at: ts("at").notNull().defaultNow(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  brandId: text("brand_id").references(() => brands.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  origin: text("origin", { enum: ["ui", "mcp", "worker", "cli"] }).notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>(),
}, (t) => [index("audit_brand_idx").on(t.brandId, t.at)]);
