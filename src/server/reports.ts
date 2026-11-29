import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "./db";
import { ApiError } from "./http";
import type { Member } from "./access";
import { restaurants } from "./schema";

/**
 * Reports count PAID bills by their business date (the trading day, which starts at the restaurant's day_starts_at,
 * so a 01:30 bill belongs to the evening before). Cancelled orders and voided dishes are left out.
 */

const DAYS = 30;
const MAX_DAYS = 366;

export const PeriodQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });

async function rows<T>(db: DB, q: ReturnType<typeof sql>): Promise<T[]> {
  return ((await db.execute(q)) as unknown as { rows: T[] }).rows;
}

/** Today's trading day for this restaurant, e.g. "2026-11-29". */
async function today(m: Member): Promise<string> {
  const [r] = await m.db.select({
    d: sql<string>`to_char((now() at time zone ${restaurants.timezone}) - ${restaurants.dayStartsAt}::interval, 'YYYY-MM-DD')`,
  }).from(restaurants).where(eq(restaurants.id, m.restaurantId));
  return r.d;
}

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The period asked for, or the last 30 trading days up to today. */
export async function period(m: Member, url: URL) {
  const q = PeriodQuery.parse({ from: url.searchParams.get("from") ?? undefined, to: url.searchParams.get("to") ?? undefined });
  const now = await today(m);
  const to = q.to ?? now;
  const from = q.from ?? addDays(to, -(DAYS - 1));
  if (from > to) throw new ApiError(422, "VALIDATION_FAILED", "'from' must not be after 'to'.", { fields: { from: "after to" } });
  if (addDays(from, MAX_DAYS) <= to) throw new ApiError(422, "VALIDATION_FAILED", `A report covers at most ${MAX_DAYS} days.`, { fields: { from: "too early" } });
  return { from, to, today: now };
}

/** Total paid each day, split by payment method. Days without sales are included as zeros, so a chart has no gaps. */
export async function daily(m: Member, p: { from: string; to: string }) {
  const data = await rows<{ businessDate: string; bills: number; qrSatang: number; cashSatang: number; otherSatang: number; totalSatang: number }>(m.db, sql`
    with days as (
      select to_char(d, 'YYYY-MM-DD') as day
      from generate_series(${p.from}::date, ${p.to}::date, interval '1 day') as d
    ),
    paid as (
      select b.id, b.business_date::text as day, b.total_satang
      from bills b
      where b.restaurant_id = ${m.restaurantId} and b.status = 'paid'
        and b.business_date between ${p.from}::date and ${p.to}::date
    ),
    by_method as (
      select paid.day,
             sum(pm.amount_satang) filter (where pm.method = 'promptpay_qr') as qr,
             sum(pm.amount_satang) filter (where pm.method = 'cash') as cash,
             sum(pm.amount_satang) filter (where pm.method not in ('promptpay_qr', 'cash')) as other
      from paid join payments pm on pm.bill_id = paid.id
      group by paid.day
    ),
    totals as (select day, count(*) as bills, sum(total_satang) as total from paid group by day)
    select days.day as "businessDate",
           coalesce(totals.bills, 0)::int as "bills",
           coalesce(by_method.qr, 0)::int as "qrSatang",
           coalesce(by_method.cash, 0)::int as "cashSatang",
           coalesce(by_method.other, 0)::int as "otherSatang",
           coalesce(totals.total, 0)::int as "totalSatang"
    from days
    left join totals on totals.day = days.day
    left join by_method on by_method.day = days.day
    order by days.day`);
  return { from: p.from, to: p.to, data };
}

/** The tiles: sales, number of bills, average bill, share by payment method, and today. */
export async function summary(m: Member, p: { from: string; to: string; today: string }) {
  const [s] = await rows<{ sales: number; bills: number; items: number }>(m.db, sql`
    select coalesce(sum(b.total_satang), 0)::int as sales,
           count(*)::int as bills,
           coalesce(sum((select sum(oi.qty) from order_items oi where oi.order_id = b.order_id and oi.status = 'active')), 0)::int as items
    from bills b
    where b.restaurant_id = ${m.restaurantId} and b.status = 'paid'
      and b.business_date between ${p.from}::date and ${p.to}::date`);
  const methods = await rows<{ method: string; amount: number }>(m.db, sql`
    select pm.method, sum(pm.amount_satang)::int as amount
    from payments pm join bills b on b.id = pm.bill_id
    where b.restaurant_id = ${m.restaurantId} and b.status = 'paid'
      and b.business_date between ${p.from}::date and ${p.to}::date
    group by pm.method`);
  const [t] = await rows<{ sales: number; bills: number }>(m.db, sql`
    select coalesce(sum(total_satang), 0)::int as sales, count(*)::int as bills
    from bills where restaurant_id = ${m.restaurantId} and status = 'paid' and business_date = ${p.today}::date`);
  return {
    from: p.from, to: p.to,
    salesSatang: s.sales,
    bills: s.bills,
    averageBillSatang: s.bills ? Math.round(s.sales / s.bills) : 0,
    averageItemsPerBill: s.bills ? Math.round((s.items / s.bills) * 10) / 10 : 0,
    byMethod: Object.fromEntries(methods.map((x) => [x.method, x.amount])) as Record<string, number>,
    today: { businessDate: p.today, salesSatang: t.sales, bills: t.bills },
  };
}

/**
 * Dishes sold in the period, most ordered first. Grouped by menu dish, so a renamed dish stays one row
 * (shown under its latest name); sales are at the prices actually charged, before service, VAT and discounts.
 */
export async function dishes(m: Member, p: { from: string; to: string }, limit: number) {
  const data = await rows<{ menuItemId: string | null; name: string; nameTh: string | null; qty: number; salesSatang: number }>(m.db, sql`
    select oi.menu_item_id as "menuItemId",
           coalesce(mi.name, max(oi.name_snapshot)) as "name",
           mi.name_th as "nameTh",
           sum(oi.qty)::int as "qty",
           sum(oi.qty * oi.price_satang)::int as "salesSatang"
    from order_items oi
    join orders o on o.id = oi.order_id
    join bills b on b.order_id = o.id and b.status = 'paid'
    left join menu_items mi on mi.id = oi.menu_item_id
    where o.restaurant_id = ${m.restaurantId} and oi.status = 'active'
      and b.business_date between ${p.from}::date and ${p.to}::date
    group by oi.menu_item_id, mi.name, mi.name_th
    order by "qty" desc, "salesSatang" desc
    limit ${limit}`);
  return { from: p.from, to: p.to, data };
}
