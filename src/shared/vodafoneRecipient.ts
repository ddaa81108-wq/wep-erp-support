/** Recipient wallets are local Egyptian numbers: exactly eleven digits. */
export function recipientDigits(value: unknown) {
  return String(value ?? '')
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632));
}
export function isVodafoneRecipient(value: unknown) {
  return /^01[0125][0-9]{8}$/.test(recipientDigits(value));
}
