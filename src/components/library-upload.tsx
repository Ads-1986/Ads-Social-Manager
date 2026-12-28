"use client";
import { useRouter } from "next/navigation";
import { Uploader } from "./upload";

export function LibraryUpload({ brandId }: { brandId: string }) {
  const router = useRouter();
  return <Uploader brandId={brandId} onUploaded={() => router.refresh()} />;
}
