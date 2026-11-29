/**
 * Thai QR Payment / PromptPay payload (EMVCo merchant-presented QR), as printed on shop QR stands.
 * Any Thai banking app can scan it; the money goes straight to the PromptPay ID's bank account.
 * The output is byte-for-byte what the open-source `promptpay-qr` library produces (checked in tests/billing.test.ts).
 */

/** One EMVCo field: 2-digit id, 2-digit length, value. */
const field = (id: string, value: string) => id + String(value.length).padStart(2, "0") + value;

/** CRC-16/CCITT-FALSE (poly 0x1021, start 0xFFFF), as EMVCo requires. Banking apps reject a code whose checksum is wrong. */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** The PromptPay account field for a mobile number (0812345678), 13-digit tax/citizen ID, or 15-digit e-wallet ID. */
function account(id: string): string | null {
  const d = id.replace(/\D/g, "");
  if (d.length === 10 && d.startsWith("0")) return field("01", ("0000000000000" + "66" + d.slice(1)).slice(-13));
  if (d.length === 13) return field("02", d);
  if (d.length === 15) return field("03", d);
  return null;
}

/**
 * The text to put in the QR for paying `amountSatang` to `promptpayId`.
 * With an amount the code is single-use ("12"): the customer's app shows the exact amount, ready to confirm.
 * Returns null if the PromptPay ID isn't a valid mobile number, tax ID or e-wallet ID.
 */
export function promptpayPayload(promptpayId: string, amountSatang: number): string | null {
  const acc = account(promptpayId);
  if (!acc || !Number.isInteger(amountSatang) || amountSatang <= 0) return null;
  const body =
    field("00", "01") +                                   // payload format
    field("01", "12") +                                   // single-use code with an amount
    field("29", field("00", "A000000677010111") + acc) +  // PromptPay credit transfer + account
    field("58", "TH") +                                   // country
    field("53", "764") +                                  // currency: Thai baht
    field("54", (amountSatang / 100).toFixed(2)) +        // amount
    "6304";                                               // checksum follows
  return body + crc16(body);
}
