export default function CustomerLoading() {
  return (
    <div className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6" role="status" aria-label="Loading page">
      <span className="sr-only">Loading page</span>
      <div className="h-8 w-56 animate-pulse rounded-xl bg-kk-line/50" />
      <div className="mt-5 h-24 animate-pulse rounded-3xl bg-kk-line/35" />
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="h-52 animate-pulse rounded-3xl bg-kk-line/35" />
        ))}
      </div>
    </div>
  );
}
