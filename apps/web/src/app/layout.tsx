import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import Script from "next/script";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { env } from "@/env";
import "@/styles/carbon.scss";
import "./globals.css";

// IBM Plex, Carbon's typefaces, downloaded at build time and served from our
// own domain. next/font declares them under their real names, which is what
// Carbon's styles ask for.
const plexSans = IBM_Plex_Sans({ subsets: ["latin"], weight: ["300", "400", "600"], display: "swap" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "600"], display: "swap", variable: "--font-plex-mono" });

const title = "OpenHarness: build your own AI agent";
const description =
  "Customize every part of an AI agent's harness, then download one binary with an OpenAI-compatible API.";

// Link previews need absolute URLs; the domain comes from SITE_URL or, in
// local development, the validated request host (so a forged Host cannot
// inject markup).
async function siteUrl(): Promise<URL> {
  const configured = env().SITE_URL;
  if (configured) return new URL(configured);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") === "http" ? "http" : "https";
  return /^[A-Za-z0-9.-]+(:\d{1,5})?$/.test(host) ? new URL(`${proto}://${host}`) : new URL("http://localhost:3000");
}

export async function generateMetadata(): Promise<Metadata> {
  const base = await siteUrl();
  return {
    metadataBase: base,
    title: { default: "OpenHarness", template: "%s · OpenHarness" },
    description,
    alternates: { canonical: "/" },
    openGraph: {
      type: "website",
      siteName: "OpenHarness",
      locale: "en_US",
      title,
      description,
      url: "/",
      images: [{ url: "/og.png", width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [{ url: "/og.png", alt: title }] },
  };
}

export const viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#000000" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const gaId = env().OPENHARNESS_GA_ID;
  // Set by the theme switch; without it the page follows the system setting.
  const saved = (await cookies()).get("oh-theme")?.value;
  const theme = saved === "light" || saved === "dark" ? saved : undefined;
  return (
    <html lang="en" data-theme={theme} className={`${plexSans.className} ${plexMono.variable}`}>
      <body>
        {children}
        {gaId && (
          <>
            <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" nonce={nonce} />
            <Script id="ga-init" strategy="afterInteractive" nonce={nonce}>
              {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}');`}
            </Script>
          </>
        )}
      </body>
    </html>
  );
}
