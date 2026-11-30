import Link from "next/link";

export function SignupUnavailableNotice({ signInHref }: { signInHref: string }) {
  return (
    <div className="rounded-3xl border border-kk-line/50 bg-kk-card/80 p-6 shadow-[0_24px_60px_-40px_rgba(28,27,27,0.45)] backdrop-blur-sm sm:p-7">
      <p role="status" className="font-inter text-sm leading-6 text-kk-cocoa">
        New account registration is disabled on the sandbox. Existing accounts can still sign in.
      </p>
      <Link
        href={signInHref}
        className="mt-5 flex h-12 w-full items-center justify-center rounded-2xl bg-kk-ink font-inter text-sm font-semibold text-white transition-colors hover:bg-kk-cocoa"
      >
        Sign in
      </Link>
    </div>
  );
}
