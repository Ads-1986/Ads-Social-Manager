/** Parte server comune a "nuovo post" e "modifica post". */
import { listAccounts } from "../core/accounts";
import type { Ctx } from "../core/access";
import { listMedia } from "../core/media";
import type { PostDetail } from "../core/posts";
import type { ComposerData } from "../app/actions";
import { Composer } from "./composer";

export async function PostEditor({ ctx, brands, brand, initial, post, locked = null, children }: {
  ctx: Ctx;
  brands: { id: string; name: string }[];
  brand: { id: string; timezone: string };
  initial: ComposerData;
  post?: PostDetail;
  locked?: string | null;
  children?: React.ReactNode;
}) {
  const accounts = await listAccounts(ctx, brand.id);
  const recent = await listMedia(ctx, brand.id, { limit: 500 });
  const library = [...recent, ...(post?.media.filter((m) => !recent.some((r) => r.id === m.id)) ?? [])];
  return (
    <Composer
      key={`${post?.id ?? brand.id}:${post?.version ?? 0}`}
      brands={brands} initial={initial} timezone={brand.timezone} locked={locked}
      accounts={accounts.map((a) => ({ id: a.id, name: a.name, platform: a.platform, provider: a.provider, disabled: a.status !== "active" }))}
      library={library.map((m) => ({ id: m.id, name: m.originalName, mime: m.mime }))}
    >
      {children}
    </Composer>
  );
}
