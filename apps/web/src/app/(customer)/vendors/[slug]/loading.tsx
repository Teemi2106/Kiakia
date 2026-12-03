export default function VendorMenuLoading() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6" role="status" aria-label="Loading vendor menu">
      <span className="sr-only">Loading vendor menu</span>
      <div className="aspect-[16/6] min-h-40 animate-pulse rounded-3xl bg-kk-line/40" />
      <div className="mt-6 h-8 w-64 animate-pulse rounded-xl bg-kk-line/50" />
      <div className="mt-3 h-4 w-40 animate-pulse rounded-lg bg-kk-line/35" />
      <div className="mt-8 flex gap-3 overflow-hidden">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} className="h-10 w-28 shrink-0 animate-pulse rounded-full bg-kk-line/35" />
        ))}
      </div>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="h-56 animate-pulse rounded-3xl bg-kk-line/35" />
        ))}
      </div>
    </div>
  );
}
