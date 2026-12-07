"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  customerRegisterSchema,
  emailSchema,
  loginSchema,
  otpCodeSchema,
  passwordSchema,
  registerSchema,
} from "@/lib/validation/auth";
import { serverEnv } from "@/lib/env.server";
import { getRoles, hasRole, isPureRider, VENDOR_ROLES } from "@/lib/auth/dal";
import { clearActiveRole, setActiveRole } from "@/lib/auth/active-role";
import { safeNextPath } from "@/lib/auth/safe-next";

/**
 * Email + password, per the Figma registration/login screens (switched
 * from Phase 0's phone-OTP flow — phone is still collected, as a profile
 * field, not the auth mechanism). Every Server Function here is a public
 * POST endpoint (Next.js's own auth guide, verbatim) — Supabase Auth is
 * the actual authority on whether credentials are valid, this code only
 * shapes the request/response around it.
 */

export interface FormState {
  readonly error?: string;
  readonly success?: string;
  /**
   * Set when signUp() succeeded but the email still needs confirming: the
   * form swaps to the code-entry step for this address.
   */
  readonly verifyEmail?: string;
  /** Email address whose password-recovery code was just requested. */
  readonly recoveryEmail?: string;
}

export type OAuthIntent = "customer" | "vendor";

/** Starts Google's PKCE flow and lets Supabase persist the verifier cookie. */
export async function startGoogleOAuth(
  nextPath: string | null,
  intent: OAuthIntent,
): Promise<{ url?: string; error?: string }> {
  const next = safeNextPath(nextPath);
  const safeIntent: OAuthIntent = intent === "vendor" ? "vendor" : "customer";
  const callback = new URL("/auth/callback", serverEnv.NEXT_PUBLIC_SITE_URL);
  callback.searchParams.set("intent", safeIntent);
  if (next) callback.searchParams.set("next", next);

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callback.toString() },
  });

  if (error || !data.url) {
    console.error("[auth] Google OAuth start failed", { code: error?.code, status: error?.status });
    return { error: "Google sign-in is unavailable right now. Please try again." };
  }
  return { url: data.url };
}

const PHONE_TAKEN_MESSAGE = "That phone number is already linked to an account. Sign in, or use a different number.";

/**
 * profiles.phone is unique, and a taken number makes the signup trigger fail,
 * which Supabase Auth surfaces as an opaque 500. Asking first turns that into
 * a real message. Fails open: if the lookup itself errors, signUp() still runs
 * and the database constraint remains the authority.
 */
async function isPhoneTaken(phone: string): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("phone_in_use", { p_phone: phone });
  if (error) {
    console.error("[auth] phone_in_use lookup failed", error.message);
    return false;
  }
  return data === true;
}

function isEmailNotConfirmed(error: { code?: string; message: string }): boolean {
  return error.code === "email_not_confirmed" || error.message.toLowerCase().includes("email not confirmed");
}

export async function registerAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const parsed = customerRegisterSchema.safeParse({
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  if (parsed.data.phone && (await isPhoneTaken(parsed.data.phone))) {
    return { error: PHONE_TAKEN_MESSAGE };
  }

  // Where to go once signed in (e.g. back to checkout with a cart in hand).
  const next = safeNextPath(formData.get("next"));
  const loginUrl = next ? `/login?next=${encodeURIComponent(next)}` : "/login";

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.fullName, ...(parsed.data.phone ? { phone: parsed.data.phone } : {}) },
      emailRedirectTo: `${serverEnv.NEXT_PUBLIC_SITE_URL}${loginUrl}`,
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("already registered")) {
      return { error: "An account with that email already exists." };
    }
    console.error("[auth] signUp failed", { status: error.status, code: error.code, message: error.message });
    return { error: "We couldn't create your account. Please try again." };
  }

  // Supabase returns a session immediately only when email confirmation is
  // disabled on the project; otherwise there's no session until the user
  // enters the emailed OTP, and redirecting to /home would just
  // bounce off proxy.ts. Handle both without assuming the project's config.
  if (data.session) {
    await setActiveRole("customer");
    redirect(next ?? "/home");
  }

  return { verifyEmail: parsed.data.email };
}

/**
 * Same signUp() call as registerAction, kept as a separate action (rather
 * than a `role` parameter on registerAction) so the /vendor/register form
 * posts to a distinct, statically-analyzable endpoint — and so the
 * post-signup redirect can go straight to the vendor application instead of
 * /home. The account itself is identical; a customer and a would-be vendor
 * both just get a Supabase auth user until /onboarding grants a vendor role.
 */
export async function vendorRegisterAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const parsed = registerSchema.safeParse({
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    phone: formData.get("phone"),
    password: formData.get("password"),
    confirmPassword: formData.get("confirmPassword"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  if (await isPhoneTaken(parsed.data.phone)) {
    return { error: PHONE_TAKEN_MESSAGE };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.fullName, phone: parsed.data.phone },
      emailRedirectTo: `${serverEnv.NEXT_PUBLIC_SITE_URL}/vendor/login`,
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("already registered")) {
      return { error: "An account with that email already exists." };
    }
    console.error("[auth] signUp failed", { status: error.status, code: error.code, message: error.message });
    return { error: "We couldn't create your account. Please try again." };
  }

  if (data.session) {
    redirect("/onboarding");
  }

  return { verifyEmail: parsed.data.email };
}

/**
 * Second half of signup: the 6-digit code from the confirmation email.
 * Supabase generates, hashes, expires and rate-limits the code; verifyOtp()
 * both confirms the email and returns a session, so no separate sign-in is
 * needed afterwards.
 */
async function verifySignupCode(formData: FormData): Promise<FormState | null> {
  const email = emailSchema.safeParse(formData.get("email"));
  const code = otpCodeSchema.safeParse(formData.get("code"));

  if (!email.success) {
    return { error: "Something went wrong. Please start again." };
  }
  if (!code.success) {
    return { verifyEmail: email.data, error: code.error.issues[0]?.message ?? "Enter the code from your email." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email: email.data, token: code.data, type: "signup" });

  if (error) {
    return { verifyEmail: email.data, error: "That code is incorrect or has expired. Check it, or request a new one." };
  }

  return null;
}

export async function verifyEmailAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const failure = await verifySignupCode(formData);
  if (failure) return failure;

  await setActiveRole("customer");
  redirect(safeNextPath(formData.get("next")) ?? "/home");
}

export async function vendorVerifyEmailAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const failure = await verifySignupCode(formData);
  if (failure) return failure;

  await setActiveRole("customer");
  redirect("/onboarding");
}

export async function resendSignupCodeAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const email = emailSchema.safeParse(formData.get("email"));
  if (!email.success) {
    return { error: "Something went wrong. Please start again." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.resend({ type: "signup", email: email.data });

  if (error) {
    console.error("[auth] resend failed", { status: error.status, code: error.code, message: error.message });
    return { error: "We couldn't send a new code just yet. Wait a moment and try again." };
  }

  return { success: "A new code is on its way." };
}

export async function loginAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    if (isEmailNotConfirmed(error)) {
      const { error: resendError } = await supabase.auth.resend({ type: "signup", email: parsed.data.email });
      if (resendError) {
        console.error("[auth] unverified login resend failed", { status: resendError.status, code: resendError.code });
        return {
          verifyEmail: parsed.data.email,
          error: "Your email still needs verification. Enter your existing code, or request a new one shortly.",
        };
      }
      return { verifyEmail: parsed.data.email, success: "Your email isn't verified yet. We sent a fresh code." };
    }
    return { error: "Incorrect email or password." };
  }

  const roles = await getRoles();

  // A pure rider account (rider role, no vendor role — see isPureRider's own
  // comment on why the auto-granted 'customer' role doesn't count) has no
  // reason to be signing into the web app at all: KiaKia Rider is a separate
  // app with its own login, and this app has no rider-facing surface for
  // that account to land on. signOut() matters here — signInWithPassword()
  // above already created a real session before this check ever ran.
  if (isPureRider(roles)) {
    await supabase.auth.signOut();
    return { error: "This account is registered as a rider. Sign in through the KiaKia Rider app instead." };
  }

  // A vendor-role account lands in vendor mode from *any* login entry
  // point, not just /vendor/login — the customer surface stays one
  // explicit switchToCustomerAction() away (see app/actions/session.ts),
  // it's never the default for an account that also holds a vendor role.
  if (hasRole(roles, ...VENDOR_ROLES)) {
    await setActiveRole("vendor");
    redirect("/dashboard");
  }

  await setActiveRole("customer");
  redirect(safeNextPath(formData.get("next")) ?? "/home");
}

/**
 * Same credential check as loginAction, but for the /vendor/login form:
 * routes an existing vendor straight to /dashboard, and anyone without a
 * vendor role yet to /onboarding to apply — never to the customer /home.
 */
export async function vendorLoginAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);

  if (error) {
    if (isEmailNotConfirmed(error)) {
      const { error: resendError } = await supabase.auth.resend({ type: "signup", email: parsed.data.email });
      if (resendError) {
        console.error("[auth] unverified vendor login resend failed", { status: resendError.status, code: resendError.code });
        return {
          verifyEmail: parsed.data.email,
          error: "Your email still needs verification. Enter your existing code, or request a new one shortly.",
        };
      }
      return { verifyEmail: parsed.data.email, success: "Your email isn't verified yet. We sent a fresh code." };
    }
    return { error: "Incorrect email or password." };
  }

  const roles = await getRoles();

  // Same reasoning as loginAction's own check — a pure rider account has no
  // legitimate reason to be at /vendor/login either, and without this it
  // would fall through to the "not a vendor yet, go apply" branch below and
  // land on /onboarding, which is not a rider-facing surface.
  if (isPureRider(roles)) {
    await supabase.auth.signOut();
    return { error: "This account is registered as a rider. Sign in through the KiaKia Rider app instead." };
  }

  if (!hasRole(roles, ...VENDOR_ROLES)) {
    // S3 (independent security review): without this, a non-vendor account
    // signing in through /vendor/login left behind whatever kk_active_role
    // cookie a previous session in this browser had set — including
    // "vendor" from an earlier vendor session on a shared device. Combined
    // with the (customer) layout's vendor-mode bounce, that stale cookie
    // could loop this account between /home (bounced to /dashboard because
    // the cookie says "vendor") and /dashboard (bounced to /home by
    // requireVendorContext() because this account doesn't actually hold a
    // vendor role). Reset to "customer" before sending it to /onboarding,
    // the same explicit signal loginAction already gives every customer
    // sign-in.
    await setActiveRole("customer");
    redirect("/onboarding");
  }

  await setActiveRole("vendor");
  redirect("/dashboard");
}

export async function requestPasswordResetAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get("email"));

  // Always return the same message whether or not the email exists —
  // confirming/denying account existence here is a user-enumeration leak.
  const genericSuccess: FormState = {
    success: "If an account exists for that email, a recovery code is on its way.",
  };

  if (!parsed.success) {
    return genericSuccess;
  }

  const supabase = await createClient();

  try {
    const { error } = await supabase.auth.resetPasswordForEmail(parsed.data);
    if (error) {
      console.error("[auth] password reset email request failed", {
        status: error.status,
        code: error.code,
      });
    }
  } catch (error) {
    console.error("[auth] password reset email request threw", {
      name: error instanceof Error ? error.name : "unknown",
    });
  }

  return { ...genericSuccess, recoveryEmail: parsed.data };
}

export async function verifyPasswordResetCodeAction(
  _prevState: FormState,
  formData: FormData,
): Promise<FormState> {
  const email = emailSchema.safeParse(formData.get("email"));
  if (!email.success) {
    return { error: "Enter the email address used for this account." };
  }

  const code = otpCodeSchema.safeParse(formData.get("code"));
  if (!code.success) {
    return {
      recoveryEmail: email.data,
      error: code.error.issues[0]?.message ?? "Enter the code from your email.",
    };
  }

  const supabase = await createClient();
  try {
    const { error } = await supabase.auth.verifyOtp({
      email: email.data,
      token: code.data,
      type: "recovery",
    });
    if (error) {
      console.error("[auth] password recovery code verification failed", {
        status: error.status,
        code: error.code,
      });
      return {
        recoveryEmail: email.data,
        error: "That code is incorrect or has expired. Request a fresh code to continue.",
      };
    }
  } catch (error) {
    console.error("[auth] password recovery code verification threw", {
      name: error instanceof Error ? error.name : "unknown",
    });
    return {
      recoveryEmail: email.data,
      error: "We couldn't verify that code right now. Please try again.",
    };
  }

  redirect("/reset-password?recovery=1");
}

export async function updatePasswordAction(_prevState: FormState, formData: FormData): Promise<FormState> {
  const parsed = passwordSchema.safeParse(formData.get("password"));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Choose a stronger password." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data });

  if (error) {
    return { error: "Your recovery session has expired. Request a fresh code to continue." };
  }

  redirect("/home");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // Clear the active-role cookie too — otherwise a shared device retains
  // vendor mode across different accounts signing in afterwards via a
  // route that doesn't itself reset it (e.g. deep-linking straight to
  // /login instead of /vendor/login).
  await clearActiveRole();
  redirect("/login");
}
