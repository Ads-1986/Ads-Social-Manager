import Link from "next/link";
import { visibleBrands } from "../../../core/access";
import { listProblems } from "../../../core/manual";
import { issuesFor, listPosts } from "../../../core/posts";
import { formatDateTime } from "../../../core/time";
import { approveManyAction, postAction } from "../../actions";
import { ActionForm } from "../../../components/action-form";
import { Filters } from "../../../components/filters";
import { BrandDot, Empty, FORMAT_LABELS, MediaThumb, PageHeader, PlatformBadge } from "../../../components/labels";
import { SelectAll } from "../../../components/select-all";
import { TargetRow } from "../../../components/targets";
import { requireCtx } from "../../server";

export default async function Approvals({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const ctx = await requireCtx();
  const brands = await visibleBrands(ctx.db, ctx.actor);
  const requested = (await searchParams).brand;
  const brandId = brands.some((b) => b.id === requested) ? requested : undefined;
  const posts = await listPosts(ctx, { brandId, status: ["in_review"] });
  const problems = await listProblems(ctx, { brandId });
  const groups = await Promise.all(brands.map(async (brand) => ({
    brand,
    posts: await Promise.all(posts.filter((p) => p.brandId === brand.id)
      .map(async (post) => ({ post, issues: await issuesFor(ctx.db, post) }))),
  })));
  const visible = groups.filter((g) => g.posts.length);

  return (
    <>
      <PageHeader title="Approvazioni">
        <Filters filters={[{ name: "brand", label: "Brand", all: "Tutti i brand", options: brands.map((b) => [b.id, b.name]) }]} />
      </PageHeader>
      {visible.length === 0 && <Empty>Nessun post da approvare.</Empty>}

      {visible.map(({ brand, posts }) => {
        const formId = `approva-${brand.id}`;
        const canApprove = brand.myRole === "approver";
        return (
          <section key={brand.id} className="mb-6" aria-label={brand.name}>
            <div className="mb-2 flex flex-wrap items-center gap-3">
              <h2 className="flex items-center gap-2"><BrandDot color={brand.color} /> {brand.name} <span className="text-muted">({posts.length})</span></h2>
              {canApprove && (
                <ActionForm id={formId} action={approveManyAction} className="flex flex-wrap items-center gap-2">
                  <SelectAll formId={formId} />
                  <button className="btn btn-primary btn-sm">Approva selezionati</button>
                </ActionForm>
              )}
              {!canApprove && <span className="text-xs text-muted">L&apos;approvazione spetta agli approvatori.</span>}
            </div>
            <ul className="card divide-y divide-line">
              {posts.map(({ post, issues }) => {
                const errors = issues.filter((i) => i.level === "error");
                return (
                  <li key={post.id} className="flex gap-3 p-3">
                    {canApprove && (
                      <input type="checkbox" form={formId} name="post" value={`${post.id}:${post.version}`} disabled={errors.length > 0}
                        aria-label={`Seleziona ${post.title}`} className="mt-1" />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Link href={`/post/${post.id}`} className="font-bold underline">{post.title}</Link>
                        <span className="text-xs text-muted">
                          {FORMAT_LABELS[post.format]} · {post.scheduledAt ? formatDateTime(post.scheduledAt, brand.timezone) : "senza data"}
                        </span>
                        {post.targets.map((t) => <PlatformBadge key={t.id} platform={t.platform} />)}
                      </p>
                      <p className="line-clamp-3 whitespace-pre-line text-muted">{post.body}</p>
                      {post.media.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {post.media.map((m) => <MediaThumb key={m.id} id={m.id} mime={m.mime} name={m.originalName} />)}
                        </div>
                      )}
                      {issues.length > 0 && (
                        <ul className="text-xs">
                          {issues.map((i, n) => (
                            <li key={n} className={i.level === "error" ? "text-bad" : "text-warn"}>
                              {i.level === "error" ? "Errore" : "Avviso"}: {i.message}
                            </li>
                          ))}
                        </ul>
                      )}
                      {canApprove && (
                        <details>
                          <summary className="cursor-pointer text-xs font-semibold">Richiedi modifiche</summary>
                          <ActionForm action={postAction} className="mt-1 flex flex-wrap gap-2">
                            <input type="hidden" name="postId" value={post.id} />
                            <input name="note" required placeholder="Cosa va cambiato" aria-label="Nota" className="min-w-0 flex-1" />
                            <button className="btn btn-sm" name="intent" value="changes">Invia richiesta</button>
                          </ActionForm>
                        </details>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <section id="problemi" className="mt-8">
        <h2 className="mb-2">Invii falliti o da controllare <span className="text-muted">({problems.length})</span></h2>
        {problems.length === 0 ? <Empty>Nessun problema di invio.</Empty> : (
          <ul className="card divide-y divide-line">
            {problems.map(({ post, target, brand }) => (
              <li key={target.id} className="p-3">
                <p className="mb-1 flex flex-wrap items-center gap-2">
                  <BrandDot color={brand.color} />
                  <Link href={`/post/${post.id}`} className="font-bold underline">{post.title}</Link>
                  <span className="text-xs text-muted">{brand.name} · {formatDateTime(post.scheduledAt!, brand.timezone)}</span>
                </p>
                <TargetRow target={target} canApprove={brand.myRole === "approver"} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
