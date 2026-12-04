"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { RESTAURANT } from "@/config/restaurant";
import { seatingTimes, freeTables } from "@/lib/availability";
import { WhatsAppText, clock } from "@/lib/format";
import { addDays, formatDate, formatTime, fromMinutes, todayLocal, toMinutes } from "@/lib/time";
import type { Booking, ChatMessage, DashboardData } from "@/lib/types";

const SLOT = RESTAURANT.slotMinutes;
const SPAN = RESTAURANT.bookingDurationMinutes / SLOT;
const POLL_MS = 4000;

// Grid columns run from first seating until the last booking would end (e.g. 19:00 → 23:00).
function gridTimes(): string[] {
  const out: string[] = [];
  const end = toMinutes(RESTAURANT.lastSeating) + RESTAURANT.bookingDurationMinutes;
  for (let m = toMinutes(RESTAURANT.firstSeating); m < end; m += SLOT) out.push(fromMinutes(m));
  return out;
}

export default function Dashboard() {
  const [date, setDate] = useState("");
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openConv, setOpenConv] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<ChatMessage[] | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => setDate(todayLocal()), []);

  const load = useCallback(async () => {
    if (!date) return;
    try {
      const res = await fetch(`/api/dashboard?date=${date}`, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Couldn't load");
      const next = json as DashboardData;
      if (next.date !== date) return; // stale response after switching days

      // Highlight bookings that arrive while the page is open
      const ids = new Set(next.bookings.map((b) => b.id));
      if (seen.current) {
        const fresh = next.bookings.find((b) => !seen.current!.has(b.id));
        if (fresh) {
          setFlash(fresh.id);
          setTimeout(() => setFlash(null), 4000);
        }
      }
      seen.current = ids;
      setData(next);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [date]);

  // Poll for live updates
  useEffect(() => {
    seen.current = null;
    setData(null);
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  // Load the open transcript (and keep it fresh)
  useEffect(() => {
    if (!openConv) {
      setTranscript(null);
      return;
    }
    let alive = true;
    const get = () =>
      fetch(`/api/conversations/${openConv}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((j) => alive && setTranscript(j.messages ?? []))
        .catch(() => {});
    get();
    const t = setInterval(get, POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [openConv]);

  async function cancel(b: Booking) {
    if (!window.confirm(`Cancel ${b.ref} for ${b.name}?`)) return;
    const res = await fetch(`/api/bookings/${b.id}/cancel`, { method: "POST" });
    if (!res.ok) window.alert((await res.json()).error ?? "Couldn't cancel");
    load();
  }

  const day = data?.bookings ?? [];
  const conversations = data?.conversations ?? [];
  const confirmed = day.filter((b) => b.status === "confirmed");
  const covers = confirmed.reduce((s, b) => s + b.partySize, 0);
  const freeAtPeak = date ? freeTables(day, date, "20:00").length : RESTAURANT.tables.length;
  const openSeatings = date ? seatingTimes().filter((t) => freeTables(day, date, t).length > 0).length : seatingTimes().length;
  const times = gridTimes();

  return (
    <div className="dash">
      <header className="dash-header">
        <div className="dash-brand">
          <span className="dash-lantern">{RESTAURANT.emoji}</span>
          <div>
            <div className="dash-name">{RESTAURANT.name}</div>
            <div className="dash-sub">Restaurant dashboard</div>
          </div>
        </div>
        <div className="dash-header-actions">
          <span className={`live-dot ${error ? "off" : ""}`}>{error ? "Offline" : "Live"}</span>
          <Link href="/about" className="dash-about">
            About
          </Link>
          <Link href="/chat" target="_blank" className="btn btn-green btn-sm">
            Open guest chat ↗
          </Link>
        </div>
      </header>

      {error && <div className="dash-banner error">Couldn&apos;t reach the database: {error}</div>}

      <section className="dash-toolbar">
        <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDays(date, -1))} disabled={!date || date <= todayLocal()}>
          ‹
        </button>
        <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="dash-date" />
        <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDays(date, 1))} disabled={!date}>
          ›
        </button>
        <span className="dash-date-label">{date && (date === todayLocal() ? `Today · ${formatDate(date)}` : formatDate(date))}</span>
        <div className="dash-spacer" />
        <span className="dash-hint">Phone numbers are masked on this public demo</span>
      </section>

      <section className="dash-stats">
        <Stat label="Bookings" value={data ? confirmed.length : "–"} />
        <Stat label="Covers" value={data ? covers : "–"} />
        <Stat label="Tables free at 8 PM" value={data ? `${freeAtPeak}/${RESTAURANT.tables.length}` : "–"} />
        <Stat label="Seatings with space" value={data ? `${openSeatings}/${seatingTimes().length}` : "–"} />
      </section>

      <section className="panel">
        <h2>Floor plan by time</h2>
        <div className="floor" style={{ gridTemplateColumns: `120px repeat(${times.length}, minmax(56px, 1fr))` }}>
          <div className="floor-corner" />
          {times.map((t) => (
            <div key={t} className={`floor-time ${toMinutes(t) > toMinutes(RESTAURANT.lastSeating) ? "after" : ""}`}>
              {formatTime(t).replace(":00", "")}
            </div>
          ))}
          {RESTAURANT.tables.map((table, row) => (
            <TableRow key={table.id} row={row + 2} label={table.label} seats={table.seats} cols={times.length}>
              {confirmed
                .filter((b) => b.tableId === table.id)
                .map((b) => {
                  const start = (toMinutes(b.time) - toMinutes(RESTAURANT.firstSeating)) / SLOT + 2;
                  return (
                    <div
                      key={b.id}
                      className={`floor-booking ${b.channel} ${flash === b.id ? "flash" : ""}`}
                      style={{ gridRow: row + 2, gridColumn: `${start} / span ${SPAN}` }}
                      title={`${b.ref} · ${b.name} · ${b.partySize} guests${b.notes ? ` · ${b.notes}` : ""}`}
                    >
                      <strong>{b.name}</strong>
                      <span>
                        {b.partySize}p · {formatTime(b.time)}
                      </span>
                    </div>
                  );
                })}
            </TableRow>
          ))}
        </div>
        <div className="floor-legend">
          <span className="dot web" /> Web chat <span className="dot whatsapp" /> WhatsApp (coming soon)
        </div>
      </section>

      <div className="dash-cols">
        <section className="panel">
          <h2>Bookings · {date && formatDate(date)}</h2>
          {!data ? (
            <p className="empty">Loading…</p>
          ) : day.length === 0 ? (
            <p className="empty">No bookings yet for this day.</p>
          ) : (
            <ul className="booking-list">
              {day.map((b) => {
                const table = RESTAURANT.tables.find((t) => t.id === b.tableId);
                return (
                  <li key={b.id} className={`${b.status} ${flash === b.id ? "flash" : ""}`}>
                    <div className="bl-time">{formatTime(b.time)}</div>
                    <div className="bl-main">
                      <div className="bl-name">
                        {b.name} <span className={`badge ${b.channel}`}>{b.channel === "web" ? "🌐 Web" : "🟢 WhatsApp"}</span>
                        {b.status === "cancelled" && <span className="badge cancelled">Cancelled</span>}
                      </div>
                      <div className="bl-meta">
                        {b.ref} · {b.partySize} guests · {table?.label} ({table?.seats} seats) · {b.phone}
                      </div>
                      {b.notes && <div className="bl-notes">📝 {b.notes}</div>}
                    </div>
                    {b.status === "confirmed" && (
                      <button className="btn btn-ghost btn-sm danger" onClick={() => cancel(b)}>
                        Cancel
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel">
          <h2>Conversations</h2>
          {!data ? (
            <p className="empty">Loading…</p>
          ) : conversations.length === 0 ? (
            <p className="empty">Guest chats will appear here.</p>
          ) : (
            <ul className="conv-list">
              {conversations.map((c) => (
                <li key={c.id} className={openConv === c.id ? "active" : ""} onClick={() => setOpenConv(openConv === c.id ? null : c.id)}>
                  <div className="conv-top">
                    <span className={`badge ${c.channel}`}>{c.channel === "web" ? "🌐 Web" : "🟢 WhatsApp"}</span>
                    <span className="conv-time">{clock(c.updatedAt)}</span>
                  </div>
                  <div className="conv-last">
                    {c.lastMessage?.role === "assistant" ? "🏮 " : ""}
                    {c.lastMessage?.text.replace(/[*_~]/g, "").replace(/\n+/g, " ").slice(0, 90)}
                  </div>
                  {c.bookings > 0 && <div className="conv-made">✅ {c.bookings} booking{c.bookings > 1 ? "s" : ""}</div>}
                </li>
              ))}
            </ul>
          )}
          {openConv && (
            <div className="transcript">
              {!transcript ? (
                <p className="empty">Loading…</p>
              ) : (
                transcript.map((m) => (
                  <div key={m.id} className={`wa-row ${m.role === "user" ? "out" : "in"}`}>
                    <div className={`wa-bubble ${m.role === "user" ? "out" : "in"}`}>
                      <WhatsAppText text={m.text} />
                      <span className="wa-meta">{clock(m.at)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

function TableRow({ row, label, seats, cols, children }: { row: number; label: string; seats: number; cols: number; children: React.ReactNode }) {
  return (
    <>
      <div className="floor-table" style={{ gridRow: row, gridColumn: 1 }}>
        {label}
        <small>{seats} seats</small>
      </div>
      {Array.from({ length: cols }, (_, i) => (
        <div key={i} className="floor-cell" style={{ gridRow: row, gridColumn: i + 2 }} />
      ))}
      {children}
    </>
  );
}
