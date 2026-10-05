import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Nav from "../components/Nav";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Tactix FM",
  description: "Take over a club and build an empire.",
  // Installed to a home screen, the game should look like an app and not a
  // browser tab (chat 42). iOS reads these rather than the web manifest.
  appleWebApp: {
    capable: true,
    title: "Tactix",
    statusBarStyle: "black-translucent",
  },
};

/**
 * The colour behind the phone's status bar and the splash screen, so an
 * installed app does not flash white before the game's own dark backdrop
 * appears. The manifest carries the same value for Android.
 */
export const viewport: Viewport = {
  themeColor: "#05090B",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Nav />
      </body>
    </html>
  );
}
