import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Evals · Little Lantern",
  robots: { index: false, follow: false },
};

export default function EvalsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
