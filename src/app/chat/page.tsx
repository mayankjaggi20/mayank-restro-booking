"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RESTAURANT } from "@/config/restaurant";
import { LIMITS } from "@/config/limits";
import { WhatsAppText, clock } from "@/lib/format";
import type { ChatMessage, ChatResponse } from "@/lib/types";

// The server stores the real conversation; this tab keeps a copy so a refresh doesn't wipe the screen.
const ACTIVE_KEY = "ll.activeChat";
const msgsKey = (id: string) => `ll.chat.${id}`;

const QUICK_REPLIES = ["Book a table for 2 tonight", "Any tables this Saturday at 8?", "What are your timings?", "Cancel my booking"];

function welcome(): ChatMessage {
  return {
    id: "welcome",
    role: "assistant",
    text: `Hi! 👋 Welcome to *${RESTAURANT.name}*.\nI can book you a table, help with a cancellation, or answer questions about timings and location. How can I help?`,
    at: new Date().toISOString(),
  };
}

function loadLocal(id: string): ChatMessage[] | null {
  try {
    const raw = sessionStorage.getItem(msgsKey(id));
    return raw ? (JSON.parse(raw) as ChatMessage[]) : null;
  } catch {
    return null;
  }
}

function saveLocal(id: string, msgs: ChatMessage[]) {
  try {
    sessionStorage.setItem(msgsKey(id), JSON.stringify(msgs));
  } catch {
    /* ignore */
  }
}

export default function ChatPage() {
  const [convId, setConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let id = sessionStorage.getItem(ACTIVE_KEY);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(ACTIVE_KEY, id);
    }
    setConvId(id);
    setMessages(loadLocal(id) ?? [welcome()]);

    fetch("/api/status")
      .then((r) => r.json())
      .then((s) => {
        if (!s.keyConfigured || !s.dbConfigured) setNotice("This demo is being set up. Please check back in a few minutes.");
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, sending, notice]);

  function update(next: ChatMessage[]) {
    setMessages(next);
    if (convId) saveLocal(convId, next);
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!convId || !trimmed || sending) return;
    if (trimmed.length > LIMITS.maxUserMessageChars) {
      setNotice(`Please keep messages under ${LIMITS.maxUserMessageChars} characters.`);
      return;
    }
    setNotice(null);
    setInput("");

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: "user", text: trimmed, at: new Date().toISOString() };
    const withUser = [...messages, userMsg];
    update(withUser);
    setSending(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: convId, message: trimmed }),
      });
      const data = (await res.json()) as ChatResponse;
      if (!data.ok) {
        setNotice(data.error);
        return;
      }
      update([...withUser, { id: crypto.randomUUID(), role: "assistant", text: data.reply, at: new Date().toISOString() }]);
    } catch {
      setNotice("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  function startOver() {
    const id = crypto.randomUUID();
    sessionStorage.setItem(ACTIVE_KEY, id);
    setConvId(id);
    const fresh = [welcome()];
    setMessages(fresh);
    saveLocal(id, fresh);
    setNotice(null);
  }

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
          <div className="wa-system">🔒 Demo restaurant. Please don&apos;t share real personal details.</div>

          {messages.map((m, i) => (
            <div key={m.id} className={`wa-row ${m.role === "user" ? "out" : "in"}`}>
              <div className={`wa-bubble ${m.role === "user" ? "out" : "in"}`}>
                <WhatsAppText text={m.text} />
                <span className="wa-meta">
                  {clock(m.at)}
                  {m.role === "user" && <span className={`wa-ticks ${i < lastUserIdx || !sending ? "read" : ""}`}>✓✓</span>}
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

          {notice && <div className="wa-system warn">{notice}</div>}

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
            autoFocus
          />
          <button type="submit" disabled={!input.trim() || sending} aria-label="Send">
            ➤
          </button>
        </form>
      </div>
    </div>
  );
}
