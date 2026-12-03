export default function AuthLoading() {
  return (
    <div className="grid min-h-[50vh] place-items-center px-4" role="status" aria-label="Loading sign-in page">
      <span className="sr-only">Loading sign-in page</span>
      <div className="w-full max-w-md space-y-4 rounded-3xl border border-border bg-surface-raised p-6">
        <div className="h-8 w-40 animate-pulse rounded-xl bg-border" />
        <div className="h-11 animate-pulse rounded-xl bg-border/60" />
        <div className="h-11 animate-pulse rounded-xl bg-border/60" />
        <div className="h-11 animate-pulse rounded-full bg-border" />
      </div>
    </div>
  );
}
