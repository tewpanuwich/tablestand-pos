"use client";
/** EN/TH strings for the admin console (kept apart from the POS strings). */
const en = {
  title: "Tablestand admin", signInTitle: "Admin sign-in", signInHint: "For the Tablestand team only. Restaurant staff sign in on the POS.",
  email: "Email", password: "Password", code: "6-digit code from your authenticator app", signIn: "Sign in", signOut: "Sign out",
  offline: "Can't reach the server. Check the connection and try again.",
  owners: "Owners", ownersHint: (n: number) => `${n} ${n === 1 ? "account" : "accounts"}. Tap one to manage it.`,
  search: "Name, phone or restaurant", newOwner: "New owner", create: "Create owner and get PIN", cancel: "Cancel",
  name: "Name", phone: "Mobile number", restaurant: "First restaurant (optional)", restaurantPh: "e.g. Krua Malee", namePh: "e.g. Malee",
  phonePh: "08x-xxx-xxxx", restaurants: "Restaurants", pin: "PIN", devices: "Devices", lastIn: "Last sign-in", never: "Never",
  st_own: "Own PIN", st_temporary: "Temporary, not used", st_temporary_expired: "Temporary, expired", st_locked: "Locked", inactive: "Turned off",
  noOwners: "No owners match.", noOwnersYet: "No owners yet. Create the first one.",
  pinFor: (n: string) => `Temporary PIN for ${n}`, pinOnce: "Shown only now. Give it to the owner by phone, LINE or in person.",
  pinUntil: (d: string) => `Works once, until ${d}`, copyPin: "Copy PIN", copyMsg: "Copy message for LINE", copied: "Copied", donePin: "Done, hide PIN",
  message: (name: string, phone: string, pin: string, until: string) =>
    `Hi ${name}, your temporary Tablestand PIN is ${pin}.\nSign in with ${phone}, then choose your own 6-digit PIN.\nIt works once, until ${until}.`,
  manage: "Manage", save: "Save changes", saved: "Saved",
  newPin: "New temporary PIN", newPinHint: "Forgotten PIN or locked out. The old PIN stops working and every device signs out.",
  signOutAll: "Sign out all devices", signOutAllHint: "Lost or stolen tablet. The PIN stays the same.",
  turnOff: "Turn account off", turnOffHint: "The owner can't sign in until it's turned on again. Every device signs out.",
  turnOn: "Turn account on", confirm: "Tap again to confirm", history: "Sign-in history", noHistory: "Nothing yet.",
  ev_account_created: "Account created", ev_temp_pin_issued: "Temporary PIN issued", ev_temp_pin_expired: "Tried an expired temporary PIN",
  ev_pin_set: "Chose own PIN", ev_pin_ok: "Signed in", ev_pin_wrong: "Wrong PIN", ev_locked: "Locked after wrong PINs",
  ev_sign_out: "Signed out", ev_auto_lock: "Auto-locked", ev_signed_out_everywhere: "All devices signed out",
  ev_account_disabled: "Account turned off", ev_account_enabled: "Account turned on", ev_profile_changed: "Name or phone changed",
  byAdmin: (e: string) => `by ${e}`, lockedUntil: (d: string) => `Locked until ${d}`, close: "Close",
};
type Dict = { [K in keyof typeof en]: (typeof en)[K] };
const th: Dict = {
  title: "Tablestand ผู้ดูแลระบบ", signInTitle: "เข้าสู่ระบบผู้ดูแล", signInHint: "สำหรับทีม Tablestand เท่านั้น พนักงานร้านเข้าสู่ระบบที่หน้า POS",
  email: "อีเมล", password: "รหัสผ่าน", code: "รหัส 6 หลักจากแอปยืนยันตัวตน", signIn: "เข้าสู่ระบบ", signOut: "ออกจากระบบ",
  offline: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง",
  owners: "เจ้าของร้าน", ownersHint: (n) => `${n} บัญชี แตะเพื่อจัดการ`,
  search: "ค้นหาชื่อ เบอร์ หรือชื่อร้าน", newOwner: "เพิ่มเจ้าของร้าน", create: "สร้างบัญชีและรับ PIN", cancel: "ยกเลิก",
  name: "ชื่อ", phone: "เบอร์มือถือ", restaurant: "ร้านแรก (ไม่บังคับ)", restaurantPh: "เช่น ครัวมาลี", namePh: "เช่น มาลี",
  phonePh: "08x-xxx-xxxx", restaurants: "ร้าน", pin: "PIN", devices: "อุปกรณ์", lastIn: "เข้าล่าสุด", never: "ยังไม่เคย",
  st_own: "ตั้ง PIN แล้ว", st_temporary: "PIN ชั่วคราว ยังไม่ใช้", st_temporary_expired: "PIN ชั่วคราว หมดอายุ", st_locked: "ถูกล็อก", inactive: "ปิดบัญชีอยู่",
  noOwners: "ไม่พบเจ้าของร้านที่ตรงกัน", noOwnersYet: "ยังไม่มีเจ้าของร้าน เพิ่มคนแรกได้เลย",
  pinFor: (n) => `PIN ชั่วคราวของ ${n}`, pinOnce: "แสดงครั้งเดียวเท่านั้น แจ้งเจ้าของร้านทางโทรศัพท์ LINE หรือบอกต่อหน้า",
  pinUntil: (d) => `ใช้ได้ครั้งเดียว ภายใน ${d}`, copyPin: "คัดลอก PIN", copyMsg: "คัดลอกข้อความส่ง LINE", copied: "คัดลอกแล้ว", donePin: "เสร็จแล้ว ซ่อน PIN",
  message: (name, phone, pin, until) =>
    `สวัสดีคุณ${name} รหัส PIN ชั่วคราวสำหรับเข้า Tablestand คือ ${pin}\nเข้าสู่ระบบด้วยเบอร์ ${phone} แล้วตั้ง PIN 6 หลักของคุณเอง\nใช้ได้ครั้งเดียว ภายใน ${until}`,
  manage: "จัดการ", save: "บันทึก", saved: "บันทึกแล้ว",
  newPin: "ออก PIN ชั่วคราวใหม่", newPinHint: "ลืม PIN หรือถูกล็อก PIN เดิมจะใช้ไม่ได้ และทุกอุปกรณ์จะออกจากระบบ",
  signOutAll: "ออกจากระบบทุกอุปกรณ์", signOutAllHint: "แท็บเล็ตหายหรือถูกขโมย PIN ยังเหมือนเดิม",
  turnOff: "ปิดบัญชี", turnOffHint: "เจ้าของร้านเข้าสู่ระบบไม่ได้จนกว่าจะเปิดบัญชีอีกครั้ง ทุกอุปกรณ์จะออกจากระบบ",
  turnOn: "เปิดบัญชี", confirm: "แตะอีกครั้งเพื่อยืนยัน", history: "ประวัติการเข้าสู่ระบบ", noHistory: "ยังไม่มีประวัติ",
  ev_account_created: "สร้างบัญชี", ev_temp_pin_issued: "ออก PIN ชั่วคราว", ev_temp_pin_expired: "ใช้ PIN ชั่วคราวที่หมดอายุ",
  ev_pin_set: "ตั้ง PIN ของตัวเอง", ev_pin_ok: "เข้าสู่ระบบ", ev_pin_wrong: "ใส่ PIN ผิด", ev_locked: "ถูกล็อกเพราะใส่ PIN ผิด",
  ev_sign_out: "ออกจากระบบ", ev_auto_lock: "ล็อกอัตโนมัติ", ev_signed_out_everywhere: "ออกจากระบบทุกอุปกรณ์",
  ev_account_disabled: "ปิดบัญชี", ev_account_enabled: "เปิดบัญชี", ev_profile_changed: "เปลี่ยนชื่อหรือเบอร์",
  byAdmin: (e) => `โดย ${e}`, lockedUntil: (d) => `ล็อกถึง ${d}`, close: "ปิด",
};
export const adminDictionaries = { en, th };
export type AdminT = Dict;
