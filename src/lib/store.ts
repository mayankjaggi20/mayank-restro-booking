"use client";
// Phase 1 storage: the browser's localStorage. The chat and the dashboard (in another tab of the
// same browser) share it and update live. Phase 2 swaps this file for Supabase.
import { useEffect, useState } from "react";
import type { Booking, Conversation } from "./types";

const KEYS = { bookings: "ll.bookings.v1", conversations: "ll.conversations.v1", accessCode: "ll.accessCode" };
const EVENT = "ll-store-change";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* storage full or blocked: ignore in the prototype */
  }
}

export const store = {
  getBookings: (): Booking[] => read(KEYS.bookings, []),
  setBookings: (b: Booking[]) => write(KEYS.bookings, b),

  getConversations: (): Conversation[] => read(KEYS.conversations, []),
  saveConversation: (c: Conversation) => {
    const all = read<Conversation[]>(KEYS.conversations, []).filter((x) => x.id !== c.id);
    write(KEYS.conversations, [c, ...all].slice(0, 50));
  },

  getAccessCode: (): string => read(KEYS.accessCode, ""),
  setAccessCode: (code: string) => write(KEYS.accessCode, code),

  resetDemo: () => {
    write(KEYS.bookings, []);
    write(KEYS.conversations, []);
  },
};

/** Re-renders when storage changes in this tab or another tab. */
export function useStore<T>(selector: () => T, initial: T): T {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const update = () => setValue(selector());
    update();
    window.addEventListener(EVENT, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener("storage", update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return value;
}
