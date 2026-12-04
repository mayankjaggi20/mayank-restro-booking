// The dashboard is public in this demo, so phone numbers are masked before they leave the server.

/** "9876543210" -> "••••••3210" */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length <= 4 ? "••••" : `••••••${digits.slice(-4)}`;
}

/** Masks anything in free text that looks like a phone number (8+ digits, spaces/dashes allowed). */
export function maskText(text: string): string {
  return text.replace(/\+?\d[\d\s-]{6,}\d/g, (m) => (m.replace(/\D/g, "").length >= 8 ? maskPhone(m) : m));
}
