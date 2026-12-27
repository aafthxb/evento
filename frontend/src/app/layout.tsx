import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import type { CSSProperties, ReactNode } from "react";

import { AuthProvider } from "@/components/AuthProvider";
import { MobileTabBar } from "@/components/MobileTabBar";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { SplashIntro } from "@/components/SplashIntro";
import { ToastProvider } from "@/components/ToastProvider";
import { BRAND } from "@/config/brand";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plus-jakarta",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: `${BRAND.name} — ${BRAND.tagline}`,
    template: `%s — ${BRAND.name}`,
  },
  description: BRAND.copy.metaDescription,
  openGraph: {
    title: `${BRAND.name} — ${BRAND.tagline}`,
    description: BRAND.copy.metaDescription,
    siteName: BRAND.name,
    type: "website",
  },
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: BRAND.name,
  },
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#F0F7FF",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const SPLASH_SKIP_SCRIPT = `(function(){try{if(sessionStorage.getItem("passiffy_splash_shown")||window.matchMedia("(prefers-reduced-motion: reduce)").matches||window.matchMedia("(display-mode: standalone)").matches||navigator.standalone===true||window.matchMedia("(max-width: 767px)").matches){document.documentElement.classList.add("skip-splash")}}catch(e){document.documentElement.classList.add("skip-splash")}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  const brandVars = {
    "--brand-primary": BRAND.colors.primary,
    "--brand-primary-hover": BRAND.colors.primaryHover,
    "--brand-primary-container": BRAND.colors.primaryContainer,
  } as CSSProperties;

  return (
    <html
      lang="en"
      style={brandVars}
      className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: SPLASH_SKIP_SCRIPT }} />
      </head>
      <body className="font-body text-on-surface antialiased">
        <AuthProvider>
          <ToastProvider>
            {children}
            <MobileTabBar />
            <PwaInstallPrompt />
            <SplashIntro />
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
