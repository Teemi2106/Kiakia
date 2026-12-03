export default function FleetLoading() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading fleet page">
      <span className="sr-only">Loading fleet page</span>
      <div className="h-8 w-56 animate-pulse rounded-xl bg-border" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="h-28 animate-pulse rounded-card bg-border/60" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-card bg-border/60" />
    </div>
  );
}
