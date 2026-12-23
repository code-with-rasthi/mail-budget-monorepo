import type { Metadata } from "next";
import { Geist, Geist_Mono, Inter, Outfit } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const siteInter = Inter({
  variable: "--font-site-inter",
  subsets: ["latin"],
  preload: false,
});

const emailOutfit = Outfit({ variable: "--font-email-outfit", subsets: ["latin"], preload: false });

export const metadata: Metadata = {
  title: "mail-budget",
  description: "Newsletter platform",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${siteInter.variable} ${emailOutfit.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
