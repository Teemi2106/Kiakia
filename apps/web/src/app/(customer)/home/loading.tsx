import { MEAL_CATEGORIES } from "@kiakia/domain";

/**
 * Keep this route shell server-rendered. Importing interactive home controls
 * here creates a statically emitted loading-boundary chunk without the
 * request nonce, which a strict-dynamic CSP correctly rejects.
 */
export default function CustomerHomeLoading() {
  return (
    <div className="mx-auto w-full max-w-7xl flex-1 px-4 pb-12 pt-5 sm:px-6 sm:pb-16 sm:pt-8">
      <header className="rounded-3xl bg-kk-card/65 px-5 py-6 shadow-[0_20px_50px_-45px_rgba(66,29,20,0.5)] sm:px-7">
        <p className="font-inter text-sm font-semibold text-kk-red-ink">Find something good for dinner</p>
        <h1 className="mt-2 font-sora text-3xl font-semibold text-kk-ink sm:text-4xl">What&apos;s the dinner plan?</h1>
        <p className="mt-2 font-inter text-sm text-kk-cocoa">Browse a category while we update nearby kitchens.</p>
      </header>

      <section aria-label="Browse by dish category" className="mt-5 space-y-4 rounded-3xl border border-kk-line/40 bg-kk-card/65 p-4 shadow-[0_20px_50px_-45px_rgba(66,29,20,0.5)] sm:p-5">
        <div className="flex items-center gap-3">
          <span className="font-inter text-[11px] font-semibold uppercase tracking-[0.22em] text-kk-cocoa">Browse</span>
          <span aria-hidden="true" className="h-px flex-1 bg-kk-line/70" />
        </div>
        <nav aria-label="Dish categories" className="flex gap-2.5 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <a href="/home" className="flex h-11 shrink-0 items-center rounded-full bg-kk-red px-4 font-inter text-sm font-semibold text-white">All</a>
          {MEAL_CATEGORIES.map((category) => (
            <a
              key={category.key}
              href={`/home?category=${encodeURIComponent(category.key)}`}
              className="flex h-11 shrink-0 items-center rounded-full border border-kk-line/70 bg-kk-card px-4 font-inter text-sm font-semibold text-kk-cocoa"
            >
              {category.label}
            </a>
          ))}
        </nav>
        <nav aria-label="Browse filters" className="flex flex-wrap gap-2">
          <a href="/home?open=1" className="rounded-full border border-kk-line/70 bg-kk-card px-3.5 py-2 font-inter text-xs font-semibold text-kk-cocoa">Open now</a>
          <a href="/home?quick=1" className="rounded-full border border-kk-line/70 bg-kk-card px-3.5 py-2 font-inter text-xs font-semibold text-kk-cocoa">Quick prep under 30 min</a>
          <a href="/home?sort=rating" className="rounded-full border border-kk-line/70 bg-kk-card px-3.5 py-2 font-inter text-xs font-semibold text-kk-cocoa">Top rated</a>
        </nav>
      </section>

      <section aria-label="Kitchens loading" className="mt-6 scroll-mt-40 sm:mt-10 lg:scroll-mt-24">
        <p role="status" className="mb-5 font-inter text-sm text-kk-cocoa">Loading nearby kitchens…</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="overflow-hidden rounded-3xl border border-kk-line/60 bg-kk-card">
              <div className="aspect-16/10 animate-pulse bg-kk-line/35" />
              <div className="space-y-2.5 p-4">
                <div className="h-5 w-2/3 animate-pulse rounded-lg bg-kk-line/35" />
                <div className="h-4 w-1/3 animate-pulse rounded-lg bg-kk-line/35" />
                <div className="h-6 w-1/2 animate-pulse rounded-lg bg-kk-line/35" />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
