import type { Metadata, Viewport } from "next";
import "./globals.css";
import Nav from "../components/Nav";
import { barlow, barlowSemiCondensed } from "./fonts/barlow";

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
      className={`${barlowSemiCondensed.variable} ${barlow.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <Nav />
      </body>
    </html>
  );
}
