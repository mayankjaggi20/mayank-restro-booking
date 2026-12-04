"use client";

import Link from "next/link";
import { useMemo, useState, useEffect, useRef } from "react";
import { RESTAURANT } from "@/config/restaurant";
import { seatingTimes, freeTables } from "@/lib/availability";
import { store, useStore } from "@/lib/store";
import { WhatsAppText, clock } from "@/lib/format";
import { addDays, formatDate, formatTime, fromMinutes, todayLocal, toMinutes } from "@/lib/time";
import type { Booking, Conversation } from "@/lib/types";

const SLOT = RESTAURANT.slotMinutes;
const SPAN = RESTAURANT.bookingDurationMinutes / SLOT;

// Grid columns run from first seating until the last booking would end (e.g. 19:00 → 23:00).
function gridTimes(): string[] {
  const out: string[] = [];
  const end = toMinutes(RESTAURANT.lastSeating) + RESTAURANT.bookingDurationMinutes;
  for (let m = toMinutes(RESTAURANT.firstSeating); m < end; m += SLOT) out.push(fromMinutes(m));
  return out;
}

const SAMPLE_GUESTS = [
  { name: "Ananya Rao", phone: "9876500011", partySize: 2, time: "19:00", notes: "Anniversary" },
  { name: "Kabir Mehta", phone: "9876500022", partySize: 4, time: "19:30" },
  { name: "Priya & friends", phone: "9876500033", partySize: 6, time: "20:00", notes: "One vegan guest" },
  { name: "Rohan Iyer", phone: "9876500044", partySize: 2, time: "20:30" },
];

export default function Dashboard() {
  const bookings = useStore<Booking[]>(store.getBookings, []);
  const conversations = useStore<Conversation[]>(store.getConversations, []);
  const [date, setDate] = useState("");
  const [openConv, setOpenConv] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => setDate(todayLocal()), []);

  // Highlight bookings that arrive live (not the ones already there when the page opened)
  const [seen, setSeen] = useState<Set<string> | null>(null);
  const mountedAt = useRef(Date.now());
  useEffect(() => {
    if (seen === null || Date.now() - mountedAt.current < 1500) {
      setSeen(new Set(bookings.map((b) => b.id)));
      return;
    }
    const fresh = bookings.find((b) => !seen.has(b.id));
    if (fresh) {
      setFlash(fresh.id);
      setSeen(new Set(bookings.map((b) => b.id)));
      const t = setTimeout(() => setFlash(null), 4000);
      return () => clearTimeout(t);
    }
  }, [bookings, seen]);

  const day = useMemo(
    () => bookings.filter((b) => b.date === date).sort((a, b) => a.time.localeCompare(b.time)),
    [bookings, date],
  );
  const confirmed = day.filter((b) => b.status === "confirmed");
  const covers = confirmed.reduce((s, b) => s + b.partySize, 0);
  const freeAtPeak = date ? freeTables(bookings, date, "20:00").length : RESTAURANT.tables.length;
  const openSeatings = date
    ? seatingTimes().filter((t) => freeTables(bookings, date, t).length > 0).length
    : seatingTimes().length;

  const times = gridTimes();
  const active = conversations.find((c) => c.id === openConv) ?? null;

  function cancel(b: Booking) {
    if (!window.confirm(`Cancel ${b.ref} for ${b.name}?`)) return;
    store.setBookings(store.getBookings().map((x) => (x.id === b.id ? { ...x, status: "cancelled" } : x)));
  }

  function loadSamples() {
    const current = store.getBookings();
    const added: Booking[] = [];
    for (const g of SAMPLE_GUESTS) {
      const all = [...current, ...added];
      const table = RESTAURANT.tables
        .filter((t) => t.seats >= g.partySize)
        .sort((a, b) => a.seats - b.seats)
        .find((t) => freeTables(all, date, g.time).some((f) => f.id === t.id));
      if (!table) continue;
      added.push({
        id: crypto.randomUUID(),
        ref: `LL-${Math.floor(1000 + Math.random() * 9000)}`,
        name: g.name,
        phone: g.phone,
        partySize: g.partySize,
        date,
        time: g.time,
        tableId: table.id,
        notes: g.notes,
        status: "confirmed",
        channel: "web",
        conversationId: "sample",
        createdAt: new Date().toISOString(),
      });
    }
    store.setBookings([...current, ...added]);
  }

  function reset() {
    if (window.confirm("Clear all demo bookings and chats stored in this browser?")) store.resetDemo();
  }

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
          <Link href="/chat" target="_blank" className="btn btn-green btn-sm">
            Open guest chat ↗
          </Link>
        </div>
      </header>

      <div className="dash-banner">
        Demo mode: bookings and chats are saved in this browser. Open the guest chat in another tab and they&apos;ll appear here live.
      </div>

      <section className="dash-toolbar">
        <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDays(date, -1))} disabled={!date || date <= todayLocal()}>
          ‹
        </button>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="dash-date" />
        <button className="btn btn-ghost btn-sm" onClick={() => setDate(addDays(date, 1))} disabled={!date}>
          ›
        </button>
        <span className="dash-date-label">{date && (date === todayLocal() ? `Today · ${formatDate(date)}` : formatDate(date))}</span>
        <div className="dash-spacer" />
        <button className="btn btn-ghost btn-sm" onClick={loadSamples} disabled={!date}>
          + Sample bookings
        </button>
        <button className="btn btn-ghost btn-sm danger" onClick={reset}>
          Reset demo
        </button>
      </section>

      <section className="dash-stats">
        <Stat label="Bookings" value={confirmed.length} />
        <Stat label="Covers" value={covers} />
        <Stat label="Tables free at 8 PM" value={`${freeAtPeak}/${RESTAURANT.tables.length}`} />
        <Stat label="Seatings with space" value={`${openSeatings}/${seatingTimes().length}`} />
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
          <span className="dot web" /> Web chat <span className="dot whatsapp" /> WhatsApp (Phase 3)
        </div>
      </section>

      <div className="dash-cols">
        <section className="panel">
          <h2>Bookings · {date && formatDate(date)}</h2>
          {day.length === 0 ? (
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
          {conversations.length === 0 ? (
            <p className="empty">Guest chats will appear here.</p>
          ) : (
            <ul className="conv-list">
              {conversations.map((c) => {
                const last = c.messages[c.messages.length - 1];
                const made = bookings.filter((b) => b.conversationId === c.id && b.status === "confirmed").length;
                return (
                  <li key={c.id} className={openConv === c.id ? "active" : ""} onClick={() => setOpenConv(openConv === c.id ? null : c.id)}>
                    <div className="conv-top">
                      <span className={`badge ${c.channel}`}>{c.channel === "web" ? "🌐 Web" : "🟢 WhatsApp"}</span>
                      <span className="conv-time">{clock(c.updatedAt)}</span>
                    </div>
                    <div className="conv-last">
                      {last?.role === "assistant" ? "🏮 " : ""}
                      {last?.text.replace(/[*_~]/g, "").replace(/\n+/g, " ").slice(0, 90)}
                    </div>
                    {made > 0 && <div className="conv-made">✅ {made} booking{made > 1 ? "s" : ""}</div>}
                  </li>
                );
              })}
            </ul>
          )}
          {active && (
            <div className="transcript">
              {active.messages.map((m) => (
                <div key={m.id} className={`wa-row ${m.role === "user" ? "out" : "in"}`}>
                  <div className={`wa-bubble ${m.role === "user" ? "out" : "in"}`}>
                    <WhatsAppText text={m.text} />
                    <span className="wa-meta">{clock(m.at)}</span>
                  </div>
                </div>
              ))}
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
