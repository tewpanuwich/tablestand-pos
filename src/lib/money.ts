/** ฿ amounts from integer satang: "฿85", "฿1,250.50". */
export function baht(satang: number): string {
  const v = satang / 100;
  return "฿" + v.toLocaleString("en-US", { minimumFractionDigits: satang % 100 ? 2 : 0, maximumFractionDigits: 2 });
}
/** Baht typed by a person ("65", "65.5") → satang, or null if it isn't a valid price. */
export function toSatang(input: string): number | null {
  const s = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
