export function AuthCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm space-y-4 border-t-4 !border-t-accent p-6">
        <p className="font-display text-sm text-muted">Ads Social Manager</p>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}
