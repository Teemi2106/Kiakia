import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ActionResponseBuffer } from "./_components/ActionResponseBuffer";
import { getTheme } from "@/lib/theme";

/**
 * Sora (display) + Inter (text) are the two families the Figma screens were
 * drawn in — every screen in the app already reaches for `font-sora` /
 * `font-inter`. Until these were loaded here and registered as `--font-sora`
 * / `--font-inter` in @kiakia/ui/tokens.css, Tailwind emitted no rule for
 * either utility and all ~590 usages silently fell through to Geist.
 */
const sora = localFont({
  src: "./fonts/Sora-latin.woff2",
  weight: "100 800",
  variable: "--font-sora-face",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Sora Latin Extended", "Sora Fallback", "Arial", "sans-serif"],
});

const inter = localFont({
  src: "./fonts/Inter-latin.woff2",
  weight: "100 900",
  variable: "--font-inter-face",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Inter Latin Extended", "Inter Fallback", "Arial", "sans-serif"],
});

const geistMono = localFont({
  src: "./fonts/GeistMono-latin.woff2",
  weight: "100 900",
  variable: "--font-geist-mono",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  fallback: ["Geist Mono Latin Extended", "Geist Mono Fallback", "ui-monospace", "monospace"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://www.kiakia.ng"),
  title: {
    default: "KiaKia — Food & goods delivery",
    template: "%s · KiaKia",
  },
  description:
    "Order food and goods from vendors near you, delivered kia kia — tracked live and in your hand in minutes.",
  applicationName: "KiaKia",
  icons: {
    icon: "/favicon.ico",
    apple: [{ url: "/pwa-icon-192.png", sizes: "192x192", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    siteName: "KiaKia",
    locale: "en_NG",
    title: "KiaKia — Food & goods delivery",
    description:
      "Order food and goods from vendors near you, delivered kia kia — tracked live and in your hand in minutes.",
    images: ["/assets/hero-banner.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "KiaKia — Food & goods delivery",
    description:
      "Order food and goods from vendors near you, delivered kia kia — tracked live and in your hand in minutes.",
    images: ["/assets/hero-banner.png"],
  },
  verification: process.env.GOOGLE_SITE_VERIFICATION
    ? { google: process.env.GOOGLE_SITE_VERIFICATION }
    : undefined,
};

export async function generateViewport(): Promise<Viewport> {
  const theme = await getTheme();

  if (theme === "dark") return { themeColor: "#151211" };
  if (theme === "light") return { themeColor: "#fcf9f8" };

  return {
    themeColor: [
      { media: "(prefers-color-scheme: light)", color: "#fcf9f8" },
      { media: "(prefers-color-scheme: dark)", color: "#151211" },
    ],
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${sora.variable} ${inter.variable} ${geistMono.variable}`}
    >
      <body className="flex min-h-screen flex-col antialiased">
        <ActionResponseBuffer />
        {children}
      </body>
    </html>
  );
}
