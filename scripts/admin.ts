/**
 * Tablestand admin commands. You are the admin, so owner accounts are managed from the server, not a website.
 *
 *   npm run admin -- create-owner "Malee" 0899999999 ["Krua Malee"]   create an owner (+ optional first restaurant)
 *   npm run admin -- new-pin 0899999999                                forgotten PIN / lockout: issue a new temporary PIN
 *   npm run admin -- list                                              list owner accounts
 *
 * Each temporary PIN is printed once, works once, and expires after 72 hours.
 */
import { getHandle } from "@/server/db";
import { ApiError } from "@/server/http";
import { createOwner, issueTempPin, listOwners } from "@/server/accounts";

function usage(): never {
  console.log(`Usage:
  npm run admin -- create-owner "<name>" <phone> ["<first restaurant name>"]
  npm run admin -- new-pin <phone>
  npm run admin -- list`);
  process.exit(1);
}

function showPin(name: string, pin: string, expiresAt: Date) {
  console.log(`\n  Temporary PIN for ${name}:  ${pin.slice(0, 3)} ${pin.slice(3)}`);
  console.log(`  Works once, until ${expiresAt.toLocaleString("en-GB", { timeZone: "Asia/Bangkok" })} (Bangkok time).`);
  console.log(`  Give it to the owner by phone, LINE or in person. It won't be shown again.\n`);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const handle = await getHandle();
  const db = handle.db;
  try {
    if (cmd === "create-owner") {
      const [name, phone, restaurantName] = args;
      if (!name || !phone) usage();
      const r = await createOwner(db, { displayName: name, phone, restaurantName });
      console.log(`Created owner ${r.user.displayName} (${r.user.phone})${r.restaurant ? ` with restaurant "${r.restaurant.name}"` : ""}.`);
      showPin(r.user.displayName, r.tempPin, r.expiresAt);
    } else if (cmd === "new-pin") {
      if (!args[0]) usage();
      const r = await issueTempPin(db, args[0]);
      console.log(`Signed ${r.user.displayName} out of every device.`);
      showPin(r.user.displayName, r.tempPin, r.expiresAt);
    } else if (cmd === "list") {
      const rows = await listOwners(db);
      if (!rows.length) console.log("No owners yet. Create one with: npm run admin -- create-owner \"<name>\" <phone>");
      for (const o of rows) {
        const pin = o.lockLevel >= 2 ? "LOCKED (needs new-pin)"
          : o.temporary ? (o.expiresAt && o.expiresAt > new Date() ? "temporary PIN, not used yet" : "temporary PIN EXPIRED")
          : "own PIN";
        console.log(`${o.name.padEnd(20)} ${o.phone}  ${pin}${o.active ? "" : "  (inactive)"}`);
      }
    } else usage();
  } catch (e) {
    if (e instanceof ApiError) { console.error(`Error: ${e.message}`); process.exitCode = 1; }
    else throw e;
  } finally {
    await handle.close();
  }
}

main();
