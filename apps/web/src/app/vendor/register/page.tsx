import type { Metadata } from "next";
import Link from "next/link";
import { vendorRegisterAction, vendorVerifyEmailAction } from "@/app/actions/auth";
import { AuthShell, AuthSwap } from "@/app/(auth)/_components/AuthShell";
import { VendorPitchCard } from "@/app/(auth)/_components/AuthStage";
import { RegisterForm } from "@/app/(auth)/_components/RegisterForm";
import { SignupUnavailableNotice } from "@/app/(auth)/_components/SignupUnavailableNotice";
import { accountRegistrationEnabled, googleSignInEnabled } from "@/lib/auth/signup-policy";

export const metadata: Metadata = {
  title: "Become a Vendor",
  description:
    "Partner with KiaKia to reach more customers, dispatch riders automatically, and get paid the moment an order is delivered.",
};

export default async function VendorRegisterPage({ searchParams }: { searchParams: Promise<{ oauth_error?: string }> }) {
  const { oauth_error: oauthErrorParam } = await searchParams;
  const registrationEnabled = accountRegistrationEnabled();
  const oauthError = oauthErrorParam === "google" ? "Google sign-in did not complete. Please try again." : null;
  return (
    <AuthShell
      variant="vendor"
      backHref="/"
      backLabel="Back to home"
      role="vendor"
      stage={{
        imageSrc: "/assets/hero-banner.png",
        altText: "A vendor plating a fresh order in their kitchen",
        eyebrow: "Partner with KiaKia",
        heading: (
          <>
            Grow your food
            <br />
            business with us.
          </>
        ),
        subheading:
          "Join the kitchens and shops delivering speed, freshness and reliability to hungry customers every day.",
        panel: <VendorPitchCard />,
        footnote: "Every store is reviewed by the KiaKia team before customers can see it. You can follow its status on your dashboard.",
      }}
      title={registrationEnabled ? "Partner with KiaKia" : "Vendor registration is closed"}
      subtitle={
        registrationEnabled
          ? "Create your account first. You'll add your store details and menu next."
          : "New accounts are currently disabled on the sandbox."
      }
      footer={<AuthSwap prompt="Already a vendor?" href="/vendor/login" cta="Sign in" />}
      legal={registrationEnabled ? (
        <p className="text-center font-inter text-xs leading-5 text-kk-cocoa/65">
          By continuing you agree to KiaKia&apos;s{" "}
          <Link href="/terms" className="underline underline-offset-2 hover:text-kk-ink">
            Vendor Terms
          </Link>
          {" and "}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-kk-ink">
            Privacy Policy
          </Link>
          .
        </p>
      ) : undefined}
    >
      {registrationEnabled ? (
        <RegisterForm
          action={vendorRegisterAction}
          verifyAction={vendorVerifyEmailAction}
          signInHref="/vendor/login"
          intent="vendor"
          oauthError={oauthError}
          showGoogleOAuth={googleSignInEnabled()}
        />
      ) : (
        <SignupUnavailableNotice signInHref="/vendor/login" />
      )}
    </AuthShell>
  );
}
