import type { Metadata } from "next";
import Link from "next/link";
import { RESTAURANT } from "@/config/restaurant";

export const metadata: Metadata = {
  title: "About this project · Little Lantern",
  description:
    "How Little Lantern works: a Claude-powered booking agent with tool use, built on Next.js, Supabase and Vercel.",
};

const GITHUB_URL = "https://github.com/mayankjaggi20/mayank-restro-booking";

const HOW_IT_WORKS: { title: string; body: string }[] = [
  {
    title: "Stack",
    body: "Next.js 16 (App Router, TypeScript) on Vercel serverless functions, Supabase (Postgres) for data, and the Anthropic TypeScript SDK for Claude.",
  },
  {
    title: "LLM agent with tool use",
    body: "Claude Haiku 5.5 calls four tools: check_availability, create_booking, find_bookings and cancel_booking, with up to 4 tool rounds per message. It is never allowed to guess availability.",
  },
  {
    title: "Server-side validation",
    body: "Every tool call is re-checked on the server (date window, seating times, party size, phone format), so a wrong model output can't create a bad booking.",
  },
  {
    title: "No double-booking, enforced by the database",
    body: "A Postgres exclusion constraint on table + 90-minute time range rejects overlapping bookings, even if two guests confirm at the same instant. The agent then tries the next free table.",
  },
  {
    title: "Locked-down data",
    body: "Row Level Security is on for every table with no public policies; only the server can read or write. Chat history stays on the server and the browser sends only the newest message.",
  },
  {
    title: "Cost and abuse guards",
    body: "Exact daily (₹20) and weekly (₹100) spend caps from a token-usage log, a per-visitor rate limit, 25 messages per chat, 500 characters per message, 400-token replies and prompt caching.",
  },
  {
    title: "Privacy",
    body: "The demo dashboard is public, so phone numbers are masked on the server (••••••3210) before they reach the browser.",
  },
  {
    title: "Testing",
    body: "Booking-logic unit checks, a race-condition test, schema tests on local Postgres (PGlite), end-to-end runs against a mock Claude API, and live tests.",
  },
];

const DECISIONS: { title: string; body: string }[] = [
  {
    title: "Small, real scope",
    body: "One restaurant, five tables, dinner only. Small enough to build properly end to end, with real constraints (table sizes, 90-minute holds, a 14-day window) that make the agent's job non-trivial.",
  },
  {
    title: "Confirm before booking",
    body: "The assistant reads back a summary and waits for an explicit “yes” before it books. A wrong booking costs more trust than one extra message.",
  },
  {
    title: "Cost caps from day one",
    body: "A public AI demo can be abused, so it runs on the cheapest Claude model with hard daily and weekly spend limits, rate limits and message caps.",
  },
  {
    title: "Meet guests where they are",
    body: "In India, people message restaurants on WhatsApp. The chat looks and reads like WhatsApp, so moving to the real channel changes the plumbing, not the experience.",
  },
  {
    title: "Phased rollout",
    body: "Phase 1: working prototype to test the conversation. Phase 2: Supabase for shared data, exact budgets and database-level safety. Phase 3: WhatsApp Cloud API on the same agent.",
  },
];

export default function About() {
  return (
    <main className="about">
      <div className="about-wrap">
        <nav className="about-nav">
          <Link href="/" className="about-back">
            ← {RESTAURANT.emoji} {RESTAURANT.name}
          </Link>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
            View code on GitHub ↗
          </a>
        </nav>

        <header className="about-hero">
          <p className="about-eyebrow">About this project</p>
          <h1>A WhatsApp-style AI host that books tables, and never double-books one.</h1>
          <p className="about-lead">
            A portfolio project by Mayank Jaggi, Product Manager. Designed and built end to end with Claude as a coding
            partner.
          </p>
        </header>

        <section className="panel about-section">
          <h2>What it does</h2>
          <p>
            Little Lantern is an AI booking assistant for a small, fictional restaurant with five tables and dinner service
            only. Guests chat with it in a familiar WhatsApp-style window. The assistant checks which tables are actually
            free, suggests other times when a slot is taken, takes the guest&apos;s name and phone number, and confirms the
            details before it books. It also handles cancellations and answers questions about the menu, hours, location
            and dietary options.
          </p>
          <p>
            Every booking and conversation shows up straight away on a live restaurant dashboard, with a floor plan by
            time. A real WhatsApp channel is planned next.
          </p>
        </section>

        <section className="panel about-section about-try">
          <h2>How to try it</h2>
          <ol className="about-steps">
            <li>
              Open the <strong>guest chat</strong> and the <strong>restaurant dashboard</strong> side by side (or the chat
              on your phone and the dashboard on your laptop).
            </li>
            <li>
              In the chat, ask for a table, e.g. <em>&ldquo;Table for 4 tomorrow at 8?&rdquo;</em>, and follow the
              assistant through to a confirmed booking reference.
            </li>
            <li>Watch the booking appear on the dashboard floor plan within a few seconds. Then try cancelling it.</li>
          </ol>
          <div className="about-actions">
            <Link href="/chat" target="_blank" className="btn btn-green">
              💬 Open guest chat ↗
            </Link>
            <Link href="/dashboard" target="_blank" className="btn btn-dark">
              📋 Open dashboard ↗
            </Link>
          </div>
        </section>

        <section className="panel about-section">
          <h2>How it works</h2>
          <div className="arch" aria-label="Architecture diagram">
            <div className="arch-box arch-guest">
              <strong>Guest chat</strong>
              <small>WhatsApp-style web UI</small>
            </div>
            <div className="arch-arrow arch-a1" aria-hidden>
              →
            </div>
            <div className="arch-box arch-server">
              <strong>/api/chat</strong>
              <small>Next.js on Vercel · guards &amp; validation</small>
            </div>
            <div className="arch-arrow arch-a2" aria-hidden>
              ⇄
            </div>
            <div className="arch-box arch-llm">
              <strong>Claude Haiku 5.5</strong>
              <small>tool use: check · book · find · cancel</small>
            </div>
            <div className="arch-arrow arch-a3" aria-hidden>
              ↓
            </div>
            <div className="arch-box arch-db">
              <strong>Supabase Postgres</strong>
              <small>bookings · conversations · messages · usage_log · RLS</small>
            </div>
            <div className="arch-arrow arch-a4" aria-hidden>
              →
            </div>
            <div className="arch-box arch-dash">
              <strong>Restaurant dashboard</strong>
              <small>live refresh every 4 s · phones masked</small>
            </div>
          </div>

          <ul className="about-list">
            {HOW_IT_WORKS.map((item) => (
              <li key={item.title}>
                <strong>{item.title}.</strong> {item.body}
              </li>
            ))}
          </ul>
        </section>

        <section className="panel about-section">
          <h2>Product decisions</h2>
          <div className="about-cards">
            {DECISIONS.map((d) => (
              <div key={d.title} className="about-card">
                <h3>{d.title}</h3>
                <p>{d.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="panel about-section about-links">
          <h2>Links</h2>
          <div className="about-actions">
            <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn btn-dark">
              GitHub repository ↗
            </a>
            <Link href="/" className="btn btn-ghost">
              ← Back to home
            </Link>
          </div>
        </section>

        <footer className="home-footer about-footer">Built by Mayank · demo project · sample restaurant data</footer>
      </div>
    </main>
  );
}
