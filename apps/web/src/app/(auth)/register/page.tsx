import type { Metadata } from "next";
import { AuthLegal, AuthShell, AuthSwap } from "../_components/AuthShell";
import { DeliveryCodeCard } from "../_components/AuthStage";
import { safeNextPath } from "@/lib/auth/safe-next";
import { accountRegistrationEnabled, googleSignInEnabled } from "@/lib/auth/signup-policy";
import { RegisterForm } from "../_components/RegisterForm";
import { SignupUnavailableNotice } from "../_components/SignupUnavailableNotice";

export const metadata: Metadata = {
  title: "Create an account",
  description:
    "Join KiaKia to experience high-velocity food delivery with zero compromises on quality.",
  openGraph: {
    title: "Create an account | KiaKia",
    description:
      "Join KiaKia to experience high-velocity food delivery with zero compromises on quality.",
    images: ["/assets/signup-image.png"],
  },
};

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ next?: string; oauth_error?: string }> }) {
  const params = await searchParams;
  const next = safeNextPath(params.next);
  const registrationEnabled = accountRegistrationEnabled();
  const oauthError = params.oauth_error === "google" ? "Google sign-in did not complete. Please try again." : null;
  const loginHref = next ? `/login?next=${encodeURIComponent(next)}` : "/login";

  return (
    <AuthShell
      backHref="/"
      backLabel="Back to home"
      role="customer"
      stage={{
        imageSrc: "/assets/signup-image.png",
        altText: "A KiaKia vendor preparing a fresh meal in their kitchen",
        eyebrow: "Zero-trust delivery",
        heading: (
          <>
            Order kia kia.
            <br />
            Pay on your terms.
          </>
        ),
        subheading:
          "Kitchens and shops down the road, a rider you can watch in real time, and your money held safely until the food is in your hand.",
        panel: <DeliveryCodeCard />,
        footnote: "Free to join. No subscription, no card stored until you order.",
      }}
      title={registrationEnabled ? "Create your account" : "Registration is closed"}
      subtitle={
        registrationEnabled
          ? "Two minutes now, and every order after this one takes seconds."
          : "New accounts are currently disabled on the sandbox."
      }
      footer={<AuthSwap prompt="Already have an account?" href={loginHref} cta="Sign in" />}
      legal={registrationEnabled ? <AuthLegal verb="creating an account," /> : undefined}
    >
      {registrationEnabled ? (
        <RegisterForm phoneOptional next={next} oauthError={oauthError} showGoogleOAuth={googleSignInEnabled()} />
      ) : (
        <SignupUnavailableNotice signInHref={loginHref} />
      )}
    </AuthShell>
  );
}
