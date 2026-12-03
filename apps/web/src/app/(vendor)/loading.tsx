export default function VendorLoading() {
  return (
    <div className="space-y-5 p-4 sm:p-6" role="status" aria-label="Loading vendor page">
      <span className="sr-only">Loading vendor page</span>
      <div className="h-8 w-64 animate-pulse rounded-xl bg-border" />
      <div className="grid gap-4 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, index) => (
          <div key={index} className="h-28 animate-pulse rounded-card bg-border/60" />
        ))}
      </div>
      <div className="h-72 animate-pulse rounded-card bg-border/60" />
    </div>
  );
}
