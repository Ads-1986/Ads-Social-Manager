import { visibleBrands } from "../../../../core/access";
import { Empty, PageHeader } from "../../../../components/labels";
import { PostEditor } from "../../../../components/post-editor";
import { requireCtx } from "../../../server";

export default async function NewPost({ searchParams }: { searchParams: Promise<{ brand?: string; data?: string }> }) {
  const ctx = await requireCtx();
  const params = await searchParams;
  const brands = await visibleBrands(ctx.db, ctx.actor);
  const brand = brands.find((b) => b.id === params.brand) ?? brands[0];
  if (!brand) return <Empty>Nessun brand disponibile.</Empty>;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.data ?? "") ? `${params.data}T09:00` : "";
  return (
    <>
      <PageHeader title="Nuovo post" />
      <PostEditor ctx={ctx} brands={brands.map((b) => ({ id: b.id, name: b.name }))} brand={brand}
        initial={{ brandId: brand.id, title: "", body: "", format: "post", date, mediaIds: [], targets: [] }} />
    </>
  );
}
