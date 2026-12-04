import Link from "next/link";
import { RESTAURANT } from "@/config/restaurant";

export default function Home() {
  return (
    <main className="home">
      <div className="home-card">
        <div className="home-lantern" aria-hidden>
          {RESTAURANT.emoji}
        </div>
        <h1>{RESTAURANT.name}</h1>
        <p className="home-tagline">{RESTAURANT.tagline}</p>
        <p className="home-desc">
          An AI booking assistant for a 5-table restaurant. Guests chat in a WhatsApp-style window; the assistant checks
          live availability, takes the booking, and it appears instantly on the restaurant&apos;s dashboard.
        </p>

        <div className="home-actions">
          <Link href="/chat" className="btn btn-green">
            💬 Chat as a guest
          </Link>
          <Link href="/dashboard" className="btn btn-dark">
            📋 Open restaurant dashboard
          </Link>
        </div>

        <Link href="/about" className="home-about">
          About this project: how it works &amp; product decisions →
        </Link>

        <p className="home-tip">
          Tip: open the chat on your phone and the dashboard on your laptop, and watch bookings arrive live.
        </p>

        <div className="home-stack">
          <span>Claude Haiku 5.5 with tool use</span>
          <span>Next.js</span>
          <span>Supabase (Postgres)</span>
          <span>Vercel</span>
          <span>WhatsApp channel: coming soon</span>
        </div>
      </div>
      <footer className="home-footer">Built by Mayank · demo project</footer>
    </main>
  );
}
