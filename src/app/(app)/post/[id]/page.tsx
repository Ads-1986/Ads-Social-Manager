import { notFound } from "next/navigation";
import { visibleBrands } from "../../../../core/access";
import { AppError } from "../../../../core/errors";
import { getPost, lockedReason } from "../../../../core/posts";
import { formatDateTime, toLocalInput } from "../../../../core/time";
import { postAction } from "../../../actions";
import { ActionForm } from "../../../../components/action-form";
import { FORMAT_LABELS, MediaThumb, PageHeader, StatusChip } from "../../../../components/labels";
import { PostEditor } from "../../../../components/post-editor";
import { TargetRow } from "../../../../components/targets";
import { requireCtx } from "../../../server";

export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireCtx();
  const post = await getPost(ctx, (await params).id).catch((error) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const brands = await visibleBrands(ctx.db, ctx.actor, { archived: true });
  const brand = brands.find((b) => b.id === post.brandId)!;
  const canApprove = brand.myRole === "approver";
  const locked = lockedReason(post);
  const sent = !["draft", "in_review", "changes_requested", "cancelled"].includes(post.status);

  return (
    <>
      <PageHeader title={post.title}>
        <StatusChip status={post.status} />
        <span className="text-xs text-muted">
          {brand.name} · {post.scheduledAt ? formatDateTime(post.scheduledAt, brand.timezone) : "senza data"}
        </span>
      </PageHeader>
      {post.status === "changes_requested" && post.reviewNote && (
        <p className="card mb-3 border-l-4 !border-l-warn p-3"><strong>Modifiche richieste:</strong> {post.reviewNote}</p>
      )}
      {sent && (
        <section className="card mb-4 p-3" aria-label="Invii">
          <h2>Invii</h2>
          {post.targets.map((t) => <TargetRow key={t.id} target={t} canApprove={canApprove} />)}
        </section>
      )}
      {locked ? (
        <section className="card space-y-2 p-3" aria-label="Contenuto">
          <p className="text-muted">{locked}</p>
          <p className="text-xs font-semibold">{FORMAT_LABELS[post.format]}</p>
          <p className="whitespace-pre-wrap">{post.body}</p>
          <div className="flex flex-wrap gap-2">
            {post.media.map((m) => <MediaThumb key={m.id} id={m.id} mime={m.mime} name={m.originalName} className="size-28" />)}
          </div>
        </section>
      ) : (
        <PostEditor ctx={ctx} brands={[{ id: brand.id, name: brand.name }]} brand={brand} post={post}
          initial={{
            brandId: post.brandId, postId: post.id, version: post.version, title: post.title, body: post.body, format: post.format,
            date: post.scheduledAt ? toLocalInput(post.scheduledAt, brand.timezone) : "",
            mediaIds: post.media.map((m) => m.id),
            targets: post.targets.map((t) => ({ accountId: t.accountId, body: t.body })),
          }}>
          {post.status !== "cancelled" && (
            <section className="card space-y-2 p-3" aria-label="Approvazione">
              <h2>Approvazione</h2>
              {post.status === "approved" && <p className="text-xs text-muted">Versione {post.approvedVersion} approvata. Se la modifichi torna da approvare.</p>}
              {(post.status === "draft" || post.status === "changes_requested") && (
                <ActionForm action={postAction}>
                  <input type="hidden" name="postId" value={post.id} />
                  <button className="btn w-full" name="intent" value="submit">Manda in revisione</button>
                </ActionForm>
              )}
              {canApprove && post.status === "in_review" && (
                <ActionForm action={postAction}>
                  <input type="hidden" name="postId" value={post.id} />
                  <input type="hidden" name="version" value={post.version} />
                  <button className="btn btn-primary w-full" name="intent" value="approve">Approva</button>
                </ActionForm>
              )}
              {canApprove && (post.status === "in_review" || post.status === "approved") && (
                <ActionForm action={postAction} className="space-y-1">
                  <input type="hidden" name="postId" value={post.id} />
                  <input name="note" required placeholder="Cosa va cambiato" aria-label="Nota" className="w-full" />
                  <button className="btn w-full" name="intent" value="changes">Richiedi modifiche</button>
                </ActionForm>
              )}
              <ActionForm action={postAction}>
                <input type="hidden" name="postId" value={post.id} />
                <button className="btn btn-danger w-full" name="intent" value="cancel">Annulla il post</button>
              </ActionForm>
            </section>
          )}
        </PostEditor>
      )}
    </>
  );
}
