/**
 * Tablestand admin commands. You are the admin, so owner accounts are managed from the server, not a website.
 *
 *   npm run admin -- create-owner "Malee" 0899999999 ["Krua Malee"]   create an owner (+ optional first restaurant)
 *   npm run admin -- new-pin 0899999999                                forgotten PIN / lockout: issue a new temporary PIN
 *   npm run admin -- list                                              list owner accounts
 *
 *   npm run admin -- create-admin you@example.com "Your name"          an account for the /admin console
 *   npm run admin -- reset-admin you@example.com                       lost password or phone: new password + new 2FA
 *   npm run admin -- list-admins
 *
 * Each temporary PIN is printed once, works once, and expires after 72 hours.
 */
import { loadEnvConfig } from "@next/env";
import { DatabaseInUseError, getHandle } from "@/server/db";
import { ApiError } from "@/server/http";
import QRCode from "qrcode";
import { createOwner, issueTempPin, listOwners } from "@/server/accounts";
import { createAdmin, listAdmins, resetAdmin } from "@/server/admin";

function usage(): never {
  console.log(`Usage:
  npm run admin -- create-owner "<name>" <phone> ["<first restaurant name>"]
  npm run admin -- new-pin <phone>
  npm run admin -- list
  npm run admin -- create-admin <email> "<name>"
  npm run admin -- reset-admin <email>
  npm run admin -- list-admins`);
  process.exit(1);
}

/** Prints the admin's one-time password and the 2FA QR code to scan with an authenticator app. */
async function showAdminSecrets(email: string, password: string, totpSecret: string, uri: string) {
  console.log(`\n  Admin console:  /admin   (sign in as ${email})`);
  console.log(`  Password:       ${password}`);
  console.log("  Save it in your password manager now. It won't be shown again.\n");
  console.log("  2FA: scan this with Google Authenticator, Microsoft Authenticator, 1Password or similar:\n");
  console.log(await QRCode.toString(uri, { type: "terminal", small: true }));
  console.log(`  Can't scan? Type this key into the app instead: ${totpSecret.replace(/(.{4})/g, "$1 ").trim()}\n`);
}

function showPin(name: string, pin: string, expiresAt: Date) {
  console.log(`\n  Temporary PIN for ${name}:  ${pin.slice(0, 3)} ${pin.slice(3)}`);
  console.log(`  Works once, until ${expiresAt.toLocaleString("en-GB", { timeZone: "Asia/Bangkok" })} (Bangkok time).`);
  console.log(`  Give it to the owner by phone, LINE or in person. It won't be shown again.\n`);
}

async function main() {
  // Same settings as the app: .env.local / .env (e.g. DATABASE_URL for Neon), so admin commands reach the same database.
  loadEnvConfig(process.cwd());
  const where = process.env.DATABASE_URL?.startsWith("postgres") ? new URL(process.env.DATABASE_URL).hostname : "the local development database";
  console.log(`Database: ${where}`);
  const [cmd, ...args] = process.argv.slice(2);
  let handle: Awaited<ReturnType<typeof getHandle>>;
  try {
    handle = await getHandle();
  } catch (e) {
    if (e instanceof DatabaseInUseError) { console.error(`Error: ${e.message}`); process.exit(1); }
    throw e;
  }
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
    } else if (cmd === "create-admin") {
      const [email, name] = args;
      if (!email) usage();
      const r = await createAdmin(db, { email, displayName: name ?? email });
      console.log(`Created admin ${r.admin.email}.`);
      await showAdminSecrets(r.admin.email, r.password, r.totpSecret, r.totpUri);
    } else if (cmd === "reset-admin") {
      if (!args[0]) usage();
      const r = await resetAdmin(db, args[0]);
      console.log(`New password and new 2FA key for ${r.admin.email}. The old ones stop working now; remove the old entry from your authenticator app.`);
      await showAdminSecrets(r.admin.email, r.password, r.totpSecret, r.totpUri);
    } else if (cmd === "list-admins") {
      const rows = await listAdmins(db);
      if (!rows.length) console.log('No admins yet. Create one with: npm run admin -- create-admin you@example.com "Your name"');
      for (const a of rows) console.log(`${a.email.padEnd(32)} ${a.name.padEnd(20)} ${a.disabledAt ? "disabled" : a.lastSignInAt ? `last sign-in ${a.lastSignInAt.toISOString()}` : "never signed in"}`);
    } else usage();
  } catch (e) {
    if (e instanceof ApiError) { console.error(`Error: ${e.message}`); process.exitCode = 1; }
    else throw e;
  } finally {
    await handle.close();
  }
}

main();
