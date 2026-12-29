// app/(marketing)/_components/Footer.tsx
import Image from "next/image";
import Link from "next/link";
import { Zap } from "lucide-react";

const COLUMNS = [
  {
    heading: "Ordering",
    links: [
      { label: "How it works", href: "/#how-it-works" },
      { label: "What we deliver", href: "/#cravings" },
      { label: "Questions", href: "/#faq" },
      { label: "Coming soon", href: undefined },
      { label: "Coming soon", href: undefined },
    ],
  },
  {
    heading: "Partners",
    links: [
      { label: "Become a vendor", href: "/partner" },
      { label: "Coming soon", href: undefined },
      { label: "Ride with KiaKia", href: "/ride" },
    ],
  },
  {
    heading: "Company",
    links: [
      { label: "Support", href: "/support" },
      { label: "Privacy policy", href: "/privacy" },
      { label: "Terms of use", href: "/terms" },
      { label: "Acceptable use policy", href: "/acceptable-use-policy" },
      { label: "Shipping and delivery policy", href: "/shipping-and-delivery-policy" },
      { label: "Returns and refund policy", href: "/returns-and-refund-policy" },
    ],
  },
] as const;

const PRELAUNCH_COLUMNS = [
  { heading: "The first serving", links: [{ label: "Launch countdown", href: "/#ticket" }, { label: "Get a launch alert", href: "/#notify" }] },
  { heading: "Join KiaKia", links: [{ label: "Become a vendor", href: "/partner" }, { label: "Ride with KiaKia", href: "/ride" }] },
  { heading: "Need a hand?", links: [{ label: "Support", href: "/support" }, { label: "Privacy policy", href: "/privacy" }, { label: "Terms of use", href: "/terms" }, { label: "Acceptable use policy", href: "/acceptable-use-policy" }, { label: "Shipping and delivery policy", href: "/shipping-and-delivery-policy" }, { label: "Returns and refund policy", href: "/returns-and-refund-policy" }] },
] as const;

export function Footer({ prelaunch = false }: { prelaunch?: boolean }) {
  const currentYear = new Date().getFullYear();
  const columns = prelaunch ? PRELAUNCH_COLUMNS : COLUMNS;

  return (
    <footer id="footer" className="relative overflow-hidden bg-kk-ink-deep px-4 pb-10 pt-16 sm:px-6 sm:pb-12 sm:pt-20 lg:px-8">
      <div aria-hidden="true" className="kk-grid pointer-events-none absolute inset-0 text-white/5" />

      <div className="relative mx-auto max-w-7xl">
        <div className="grid gap-12 md:grid-cols-[1.3fr_repeat(3,1fr)] md:gap-8">
          <div>
            {/* The logo asset is drawn on a light plate, so it gets a cream
                chip rather than sitting directly on the dark ground. */}
            <Link href="/" className="inline-flex rounded-2xl bg-kk-cream px-4 py-3">
              <Image
                src="/assets/logo-mark.png"
                alt="KiaKia"
                width={1104}
                height={270}
                className="h-7 w-auto"
              />
            </Link>
            <p className="mt-6 max-w-xs font-inter text-[15px] leading-7 text-white/55">
              {prelaunch
                ? "Lagos, your next favourite meal is getting closer. We’ll be ready soon."
                : "Hot food and everyday goods from the kitchens and shops around your street, at your door, fast fast."}
            </p>
            <div className="mt-6 flex flex-col gap-2.5 font-inter text-[13px] text-white/45">
              <p>KiaKia is owned and operated by KIAKIA LIMITED.</p>
              <a href="mailto:support@kiakia.ng" className="hover:text-white">support@kiakia.ng</a>
              <a href="tel:+2349038092912" className="hover:text-white">0903 809 2912</a>
              <span className="inline-flex items-center gap-2">
                <Zap className="size-4 text-kk-red" />
                KiaKia means fast fast
              </span>
            </div>
          </div>

          {columns.map((column) => (
            <nav key={column.heading} aria-label={column.heading}>
              <h2 className="font-inter text-[11px] font-semibold uppercase tracking-[0.2em] text-white/40">
                {column.heading}
              </h2>
              <ul className="mt-5 space-y-3.5">
                {column.links.map((link, index) => (
                  <li key={`${column.heading}-${index}`}>
                    {link.href ? (
                      <Link
                        href={link.href}
                        className="group inline-flex items-center font-inter text-[15px] text-white/70 transition-colors hover:text-white"
                      >
                        <span className="mr-0 h-px w-0 bg-kk-red transition-all duration-300 group-hover:mr-2 group-hover:w-4" />
                        {link.label}
                      </Link>
                    ) : (
                      <span className="inline-flex items-center font-inter text-[15px] text-white/45">
                        {link.label}
                      </span>
                    )}
                  </li>
                ))}
                {!prelaunch && column.heading === "Partners" && (
                  <li className="font-inter text-[15px] text-white/25">
                    Rider sign-up
                    <span className="ml-2 rounded-full border border-white/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-widest">
                      soon
                    </span>
                  </li>
                )}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-14 flex flex-col gap-4 border-t border-white/10 pt-7 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-inter text-[13px] text-white/40">
            © {currentYear} KiaKia Food Delivery. {prelaunch ? "Good things take a little prep." : "Fast. Fresh. Reliable."}
          </p>
          <p className="font-inter text-[13px] text-white/40">
            {prelaunch ? "Made for Lagos appetites. Delivered fast fast." : "Your money moves when your food does."}
          </p>
        </div>
      </div>
    </footer>
  );
}
