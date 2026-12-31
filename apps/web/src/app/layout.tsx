import type { Metadata } from "next";
import { Bricolage_Grotesque, Cormorant_Garamond, DM_Sans, Geist, Geist_Mono, Inter, Lora, Outfit, Playfair_Display, Space_Grotesk } from "next/font/google";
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
const bricolage = Bricolage_Grotesque({ variable: "--font-site-bricolage", subsets: ["latin"], preload: false });
const dmSans = DM_Sans({ variable: "--font-site-dm-sans", subsets: ["latin"], preload: false });
const playfair = Playfair_Display({ variable: "--font-site-playfair", subsets: ["latin"], preload: false });
const lora = Lora({ variable: "--font-site-lora", subsets: ["latin"], preload: false });
const spaceGrotesk = Space_Grotesk({ variable: "--font-site-space-grotesk", subsets: ["latin"], preload: false });
const avenueCormorant = Cormorant_Garamond({
  variable: "--font-avenue-cormorant",
  subsets: ["latin"],
  weight: "500",
  style: "italic",
  preload: false,
});

export const metadata: Metadata = {
  title: "Publinn",
  description: "Newsletter platform",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${siteInter.variable} ${emailOutfit.variable} ${bricolage.variable} ${dmSans.variable} ${playfair.variable} ${lora.variable} ${spaceGrotesk.variable} ${avenueCormorant.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
