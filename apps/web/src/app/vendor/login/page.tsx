import type { Metadata } from "next";
import { vendorLoginAction } from "@/app/actions/auth";
import { AuthLegal, AuthShell, AuthSwap } from "@/app/(auth)/_components/AuthShell";
import { VendorPayoutCard } from "@/app/(auth)/_components/AuthStage";
import { LoginForm } from "@/app/(auth)/_components/LoginForm";
import { accountRegistrationEnabled, googleSignInEnabled } from "@/lib/auth/signup-policy";

export const metadata: Metadata = {
  title: "Vendor sign in",
  description: "Sign in to your KiaKia vendor dashboard to manage orders, menu and payouts.",
};

export default async function VendorLoginPage({ searchParams }: { searchParams: Promise<{ oauth_error?: string }> }) {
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
        altText: "A busy commercial kitchen preparing orders",
        eyebrow: "Partner dashboard",
        heading: (
          <>
            Your kitchen,
            <br />
            open for business.
          </>
        ),
        subheading:
          "Live orders, menu control, rider dispatch and a wallet that settles the moment a customer confirms delivery.",
        panel: <VendorPayoutCard />,
        footnote: "You get paid too. Funds are ring-fenced before a rider is ever assigned.",
      }}
      title="Partner login"
      subtitle="Access your dashboard to manage incoming orders and your menu."
      footer={registrationEnabled ? (
        <AuthSwap prompt="Ready to reach more customers?" href="/vendor/register" cta="Become a vendor" />
      ) : (
        <p className="text-center font-inter text-sm text-kk-cocoa">New vendor registration is disabled on the sandbox.</p>
      )}
      legal={<AuthLegal verb="signing in," />}
    >
      <LoginForm action={vendorLoginAction} intent="vendor" oauthError={oauthError} showGoogleOAuth={googleSignInEnabled()} />
    </AuthShell>
  );
}
