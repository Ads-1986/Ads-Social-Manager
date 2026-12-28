import Link from "next/link";

export default function NotFound() {
  return (
    <main className="p-8">
      <h1>Pagina non trovata</h1>
      <p className="mt-2"><Link className="underline" href="/">Torna alla panoramica</Link></p>
    </main>
  );
}
