"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RESTAURANT } from "@/config/restaurant";
import { LIMITS } from "@/config/limits";
import { store } from "@/lib/store";
import { WhatsAppText, clock } from "@/lib/format";
import type { AgentEvent, Booking, ChatMessage, ChatResponse, Conversation } from "@/lib/types";

const ACTIVE_KEY = "ll.activeChat";

const QUICK_REPLIES = ["Book a table for 2 tonight", "Any tables this Saturday at 8?", "What's on the menu?", "Cancel my booking"];

function welcome(): ChatMessage {
  return {
    id: "welcome",
    role: "assistant",
    text: `Hi! 👋 Welcome to *${RESTAURANT.name}*.\nI can book you a table, help with a cancellation, or answer questions about the menu and timings. How can I help?`,
    at: new Date().toISOString(),
  };
}

function newConversation(): Conversation {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), channel: "web", startedAt: now, updatedAt: now, messages: [welcome()] };
}

function applyEvents(current: Booking[], events: AgentEvent[]): Booking[] {
  const next = [...current];
  for (const e of events) {
    const i = next.findIndex((b) => b.id === e.booking.id);
    if (i >= 0) next[i] = e.booking;
    else next.push(e.booking);
  }
  return next;
}

type Notice = { id: string; text: string };

export default function ChatPage() {
  const [conv, setConv] = useState<Conversation | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [needCode, setNeedCode] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Load (or start) the conversation for this tab
  useEffect(() => {
    const activeId = sessionStorage.getItem(ACTIVE_KEY);
    const existing = activeId ? store.getConversations().find((c) => c.id === activeId) : undefined;
    const c = existing ?? newConversation();
    sessionStorage.setItem(ACTIVE_KEY, c.id);
    setConv(c);

    fetch("/api/status")
      .then((r) => r.json())
      .then((s) => {
        if (s.accessCodeRequired && !store.getAccessCode()) setNeedCode(true);
        if (!s.keyConfigured) setNotice({ id: "key", text: "Setup needed: add ANTHROPIC_API_KEY in Vercel → Settings → Environment Variables, then redeploy." });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [conv?.messages.length, sending, notice]);

  function persist(c: Conversation) {
    setConv(c);
    // Only save to the dashboard once the guest has said something
    if (c.messages.some((m) => m.role === "user")) store.saveConversation(c);
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!conv || !trimmed || sending) return;
    if (trimmed.length > LIMITS.maxUserMessageChars) {
      setNotice({ id: crypto.randomUUID(), text: `Please keep messages under ${LIMITS.maxUserMessageChars} characters.` });
      return;
    }
    setNotice(null);
    setInput("");

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: "user", text: trimmed, at: new Date().toISOString() };
    const withUser: Conversation = { ...conv, messages: [...conv.messages, userMsg], updatedAt: userMsg.at };
    persist(withUser);
    setSending(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: withUser.id,
          messages: withUser.messages.map((m) => ({ role: m.role, text: m.text })),
          bookings: store.getBookings(),
          accessCode: store.getAccessCode(),
        }),
      });
      const data = (await res.json()) as ChatResponse;

      if (!data.ok) {
        if (data.code === "access_code") {
          store.setAccessCode("");
          setNeedCode(true);
        }
        setNotice({ id: crypto.randomUUID(), text: data.error });
        return;
      }

      if (data.events.length) store.setBookings(applyEvents(store.getBookings(), data.events));
      const botMsg: ChatMessage = { id: crypto.randomUUID(), role: "assistant", text: data.reply, at: new Date().toISOString() };
      persist({ ...withUser, messages: [...withUser.messages, botMsg], updatedAt: botMsg.at });
    } catch {
      setNotice({ id: crypto.randomUUID(), text: "Couldn't reach the server. Check your connection and try again." });
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function startOver() {
    const c = newConversation();
    sessionStorage.setItem(ACTIVE_KEY, c.id);
    setConv(c);
    setNotice(null);
  }

  function saveCode() {
    if (!codeInput.trim()) return;
    store.setAccessCode(codeInput.trim());
    setNeedCode(false);
    setNotice(null);
  }

  const messages = conv?.messages ?? [];
  const showQuick = messages.length === 1 && !sending;
  const lastUserIdx = messages.map((m) => m.role).lastIndexOf("user");

  return (
    <div className="chat-shell">
      <div className="phone">
        <header className="wa-header">
          <Link href="/" className="wa-back" aria-label="Back">
            ‹
          </Link>
          <div className="wa-avatar">{RESTAURANT.emoji}</div>
          <div className="wa-title">
            <div className="wa-name">{RESTAURANT.name}</div>
            <div className="wa-status">{sending ? "typing…" : "online"}</div>
          </div>
          <button className="wa-icon-btn" onClick={startOver} title="Start a new chat">
            ↻
          </button>
          <Link href="/dashboard" className="wa-icon-btn" title="Restaurant dashboard">
            📋
          </Link>
        </header>

        <div className="wa-body" ref={scrollRef}>
          <div className="wa-system">🔒 Demo chat. Bookings are stored in this browser only.</div>

          {messages.map((m, i) => (
            <div key={m.id} className={`wa-row ${m.role === "user" ? "out" : "in"}`}>
              <div className={`wa-bubble ${m.role === "user" ? "out" : "in"}`}>
                <WhatsAppText text={m.text} />
                <span className="wa-meta">
                  {clock(m.at)}
                  {m.role === "user" && (
                    <span className={`wa-ticks ${i < lastUserIdx || !sending ? "read" : ""}`}>✓✓</span>
                  )}
                </span>
              </div>
            </div>
          ))}

          {sending && (
            <div className="wa-row in">
              <div className="wa-bubble in wa-typing" aria-label="typing">
                <span />
                <span />
                <span />
              </div>
            </div>
          )}

          {notice && <div className="wa-system warn">{notice.text}</div>}

          {showQuick && (
            <div className="wa-quick">
              {QUICK_REPLIES.map((q) => (
                <button key={q} onClick={() => send(q)}>
                  {q}
                </button>
              ))}
            </div>
          )}
        </div>

        <form
          className="wa-input"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Message"
            maxLength={LIMITS.maxUserMessageChars}
            disabled={needCode}
            autoFocus
          />
          <button type="submit" disabled={!input.trim() || sending || needCode} aria-label="Send">
            ➤
          </button>
        </form>

        {needCode && (
          <div className="wa-overlay">
            <div className="wa-code-card">
              <h3>Demo access code</h3>
              <p>This demo is protected to keep API costs down. Enter the code you were given.</p>
              <input value={codeInput} onChange={(e) => setCodeInput(e.target.value)} placeholder="Access code" onKeyDown={(e) => e.key === "Enter" && saveCode()} />
              <button className="btn btn-green" onClick={saveCode}>
                Continue
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
