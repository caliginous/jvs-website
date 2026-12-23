import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { SpeedInsights } from '@vercel/speed-insights/next';
import {
  isPreviewOrRestrictedEnvironment,
  shouldBlockIndexing,
  shouldSuppressAnalytics,
} from '@/lib/envPolicy';

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export function generateMetadata(): Metadata {
  const blockIndexing = shouldBlockIndexing();
  return {
    title: "JVS - Jewish, Vegan, Sustainable",
    description: "Jewish Vegan Society - Promoting Jewish veganism and sustainability",
    keywords: ["Jewish", "Vegan", "Sustainability", "Community"],
    authors: [{ name: "Jewish Vegan Society" }],
    openGraph: {
      title: "JVS - Jewish, Vegan, Sustainable",
      description: "Jewish Vegan Society - Promoting Jewish veganism and sustainability",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title: "JVS - Jewish, Vegan, Sustainable",
      description: "Jewish Vegan Society - Promoting Jewish veganism and sustainability",
    },
    robots: {
      index: !blockIndexing,
      follow: !blockIndexing,
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const suppressAnalytics = shouldSuppressAnalytics();
  const restricted = isPreviewOrRestrictedEnvironment();

  return (
    <html
      lang="en"
      data-jvs-env={restricted ? 'preview' : 'default'}
      data-jvs-analytics={suppressAnalytics ? 'disabled' : 'enabled'}
    >
      <head>
        {/* Google Tag Manager (production only; suppressed in preview/unknown) */}
        {!suppressAnalytics ? (
          <script
            dangerouslySetInnerHTML={{
              __html: `
              (function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
              new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
              j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
              'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
              })(window,document,'script','dataLayer','GTM-TJT5TZLX');
            `,
            }}
          />
        ) : null}
      </head>
      <body className={`${inter.variable} font-sans antialiased`}>
        {/* Google Tag Manager (noscript) */}
        {!suppressAnalytics ? (
          <noscript>
            <iframe
              src="https://www.googletagmanager.com/ns.html?id=GTM-TJT5TZLX"
              height="0"
              width="0"
              style={{ display: 'none', visibility: 'hidden' }}
            />
          </noscript>
        ) : null}
        {children}
        {!suppressAnalytics ? <SpeedInsights /> : null}
      </body>
    </html>
  );
}
