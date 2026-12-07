"use client";

import {
  requestPasswordResetAction,
  verifyPasswordResetCodeAction,
  type FormState,
} from "@/app/actions/auth";
import { KeyRound, MailCheck } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { AuthField } from "./AuthField";
import { AuthError, AuthSubmit } from "./AuthFeedback";

const initialState: FormState = {};
const RESEND_COOLDOWN_SECONDS = 60;

export function ResetPasswordCodeForm({ email }: { email: string }) {
  const [state, formAction, pending] = useActionState(verifyPasswordResetCodeAction, initialState);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);
  const resendWithCooldown = async (previousState: FormState, formData: FormData): Promise<FormState> => {
    const result = await requestPasswordResetAction(previousState, formData);
    if (result.success) setCooldown(RESEND_COOLDOWN_SECONDS);
    return result;
  };
  const [resendState, resendAction, resending] = useActionState(resendWithCooldown, initialState);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  return (
    <div className="rounded-3xl border border-kk-line/50 bg-kk-card/80 p-6 shadow-[0_24px_60px_-40px_rgba(28,27,27,0.45)] backdrop-blur-sm sm:p-7">
      <div className="text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-positive-surface">
          <MailCheck className="size-6 text-kk-green-ink" />
        </span>
        <h2 className="mt-5 font-sora text-xl font-bold tracking-[-0.02em] text-kk-ink">Enter your code</h2>
        <p className="mt-2 font-inter text-[14px] leading-6 text-kk-cocoa">
          If an account exists for <span className="font-semibold text-kk-ink">{email}</span>, a recovery code has
          been sent. Enter it below, then choose a new password.
        </p>
      </div>

      <form action={formAction} className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="email" value={email} />
        <AuthError message={state.error} />

        <AuthField
          name="code"
          type="text"
          label="Recovery code"
          icon={KeyRound}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6,10}"
          minLength={6}
          maxLength={10}
          autoFocus
          required
        />

        <AuthSubmit pending={pending}>Verify code</AuthSubmit>
      </form>

      <div className="mt-5 flex flex-col items-center gap-3 text-center">
        {resendState.success ? (
          <p role="status" className="font-inter text-sm text-kk-green-ink">
            {resendState.success}
          </p>
        ) : null}
        <form action={resendAction}>
          <input type="hidden" name="email" value={email} />
          <button
            type="submit"
            disabled={resending || cooldown > 0}
            className="font-inter text-sm font-semibold text-(--auth-accent-ink) underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
          >
            {resending
              ? "Sending…"
              : cooldown > 0
                ? `Resend code in ${cooldown}s`
                : "Resend code"}
          </button>
        </form>
        <Link
          href="/forgot-password"
          className="font-inter text-sm font-medium text-kk-cocoa underline-offset-4 hover:text-kk-ink hover:underline"
        >
          Use a different email
        </Link>
      </div>
    </div>
  );
}
