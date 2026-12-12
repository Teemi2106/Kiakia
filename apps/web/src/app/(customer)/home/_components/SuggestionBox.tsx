"use client";

import { MessageCircleHeart, Send } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { submitSuggestion } from "@/app/actions/suggestions";

export function SuggestionBox({ signedIn }: { signedIn: boolean }) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; error?: string } | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setResult(null);
    const response = await submitSuggestion(message);
    setResult(response);
    if (response.ok) setMessage("");
    setPending(false);
  }

  return (
    <section className="mt-12 rounded-3xl border border-kk-line/70 bg-kk-card p-5 sm:p-7" aria-labelledby="suggestion-title">
      <div className="flex flex-col gap-5 sm:flex-row sm:gap-6">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-kk-red/10 text-kk-red-ink"><MessageCircleHeart className="size-5" aria-hidden="true" /></div>
        <div className="min-w-0 flex-1">
          <h2 id="suggestion-title" className="font-sora text-xl font-semibold text-kk-ink">Have an idea for KiaKia?</h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-kk-cocoa">We&apos;re always looking for ways to make your experience better. Share what&apos;s on your mind with our team.</p>
          {signedIn ? (
            <form onSubmit={submit} className="mt-4">
              <label htmlFor="suggestion-message" className="sr-only">Your suggestion</label>
              <textarea id="suggestion-message" value={message} onChange={(event) => setMessage(event.target.value)} minLength={10} maxLength={2000} required rows={3} placeholder="Tell us what you think..." className="w-full resize-y rounded-2xl border border-kk-line bg-kk-fill/50 px-4 py-3 text-base text-kk-ink placeholder:text-kk-cocoa/60 focus:border-kk-red focus:outline-none focus:ring-2 focus:ring-kk-red/20 lg:text-sm" />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p aria-live="polite" className={result?.ok ? "text-sm text-kk-ink" : "text-sm text-kk-red-ink"}>{result?.ok ? "Thank you for helping us improve KiaKia." : result?.error}</p>
                <button type="submit" disabled={pending} className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-kk-red px-5 text-sm font-semibold text-white transition-colors hover:bg-kk-red-hover disabled:opacity-60"><Send className="size-4" aria-hidden="true" />{pending ? "Sending..." : "Send suggestion"}</button>
              </div>
            </form>
          ) : (
            <Link href="/login?next=%2Fhome" className="mt-4 inline-flex h-11 items-center rounded-full bg-kk-red px-5 text-sm font-semibold text-white hover:bg-kk-red-hover">Sign in to share an idea</Link>
          )}
        </div>
      </div>
    </section>
  );
}
