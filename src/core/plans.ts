import { and, desc, eq } from "drizzle-orm";
import { requireBrand, type Ctx } from "./access";
import type { Tx } from "./db";
import { plans } from "./db/schema";
import { invalid } from "./errors";

export type PlanInput = { externalRef: string; title: string; periodStart: string; periodEnd: string };
export type Plan = typeof plans.$inferSelect;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function upsertPlanTx(tx: Tx, brandId: string, input: PlanInput): Promise<Plan> {
  if (!input.externalRef.trim() || !input.title.trim()) throw invalid("Il piano richiede external_ref e titolo.");
  if (!DAY.test(input.periodStart) || !DAY.test(input.periodEnd) || input.periodEnd < input.periodStart) {
    throw invalid("Periodo del piano non valido (AAAA-MM-GG).");
  }
  const values = { title: input.title.trim(), periodStart: input.periodStart, periodEnd: input.periodEnd };
  const [row] = await tx.insert(plans).values({ brandId, externalRef: input.externalRef.trim(), ...values })
    .onConflictDoUpdate({ target: [plans.brandId, plans.externalRef], set: values }).returning();
  return row!;
}

export async function listPlans(ctx: Ctx, brandId: string): Promise<Plan[]> {
  await requireBrand(ctx.db, ctx.actor, brandId);
  return ctx.db.select().from(plans).where(eq(plans.brandId, brandId)).orderBy(desc(plans.periodStart));
}

export async function findPlan(ctx: Ctx, brandId: string, externalRef: string): Promise<Plan | undefined> {
  await requireBrand(ctx.db, ctx.actor, brandId);
  const [row] = await ctx.db.select().from(plans).where(and(eq(plans.brandId, brandId), eq(plans.externalRef, externalRef)));
  return row;
}
