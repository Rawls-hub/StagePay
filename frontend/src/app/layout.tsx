import type { Metadata } from "next";
import { WalletProvider } from "@/hooks/use-wallet";
import "./globals.css";

export const metadata: Metadata = {
  title: "StagePay",
  description: "Milestone-based payments, protected by agreement.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body>
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}