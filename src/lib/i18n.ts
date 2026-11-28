"use client";
/** EN/TH strings. Grows screen by screen; values may be functions for counts and names. */
const en = {
  signInTitle: "Sign in", signInHint: "Use the mobile number registered for you.", phone: "Mobile number", next: "Next",
  phoneBad: "Enter a 10-digit mobile number that starts with 0.",
  hi: (n: string) => `Hi, ${n}`, welcome: (n: string) => `Welcome, ${n}`,
  enterPin: "Enter your 6-digit PIN", tempHint: "First time? Enter the temporary PIN you got from Tablestand.",
  setPinTitle: "Create your 6-digit PIN", setPinHint: "Temporary PIN accepted. Choose your own 6 digits; you’ll use them every time you sign in.",
  confirmPinTitle: "Enter the same PIN again", pinMismatch: "The PINs didn’t match. Choose your PIN again.",
  pinWrong: (n: number) => `Wrong PIN. ${n} ${n === 1 ? "try" : "tries"} left.`,
  lockedFor: (m: number) => `Too many wrong PINs. Try again in ${m} min.`,
  lockedAdmin: "This account is locked. Ask Tablestand support for a temporary PIN.",
  notYou: "Not you? Use another number", forgotPin: "Forgot your PIN? Tablestand support can give you a temporary one.",
  tempExpired: "This temporary PIN has expired. Contact Tablestand support for a new one.",
  pinWeak: "That PIN is too easy to guess. Avoid repeated or sequential digits.", pinSameAsTemp: "Choose a new PIN, not the temporary one.",
  digitDel: "Delete last digit", offline: "Can’t reach the server. Check the connection and try again.",
  lock: "Lock", signOut: "Sign out", autoLocked: "Locked after 10 minutes without activity.", restaurants: "Restaurants",
  addRest: "Add restaurant", restName: "Restaurant name", namePh: "e.g. Krua Mae Somsri",
  ppOpt: "PromptPay ID (optional)", ppPh: "Mobile or 13-digit tax ID", svc: "Service charge %", vat: "VAT %", create: "Create restaurant",
  welcomeHint: "Create your first restaurant to get started. You can add more later.",
  starterNote: "Sign-in and restaurants are connected to the real API. The floor plan, menu, orders and bills come next.",
  owner: "Owner", settings: "Settings", vatLine: (v: number, s: number) => `VAT ${v}% · service ${s}%`, noPP: "No PromptPay ID yet",
};
type Dict = { [K in keyof typeof en]: (typeof en)[K] };
const th: Dict = {
  signInTitle: "เข้าสู่ระบบ", signInHint: "ใช้เบอร์มือถือที่ลงทะเบียนไว้ให้คุณ", phone: "เบอร์มือถือ", next: "ถัดไป",
  phoneBad: "กรอกเบอร์มือถือ 10 หลักที่ขึ้นต้นด้วย 0",
  hi: (n) => `สวัสดี ${n}`, welcome: (n) => `ยินดีต้อนรับ ${n}`,
  enterPin: "ใส่รหัส PIN 6 หลัก", tempHint: "เข้าใช้ครั้งแรก? ใส่รหัส PIN ชั่วคราวที่ได้รับจาก Tablestand",
  setPinTitle: "ตั้งรหัส PIN 6 หลัก", setPinHint: "รหัสชั่วคราวถูกต้อง ตั้งรหัส 6 หลักของคุณเอง ใช้ทุกครั้งที่เข้าสู่ระบบ",
  confirmPinTitle: "ใส่รหัส PIN เดิมอีกครั้ง", pinMismatch: "รหัส PIN ไม่ตรงกัน กรุณาตั้งใหม่อีกครั้ง",
  pinWrong: (n) => `รหัส PIN ไม่ถูกต้อง ลองได้อีก ${n} ครั้ง`,
  lockedFor: (m) => `ใส่รหัสผิดหลายครั้งเกินไป ลองใหม่ใน ${m} นาที`,
  lockedAdmin: "บัญชีนี้ถูกล็อก ติดต่อฝ่ายดูแลระบบ Tablestand เพื่อขอรหัสชั่วคราว",
  notYou: "ไม่ใช่คุณ? ใช้เบอร์อื่น", forgotPin: "ลืมรหัส PIN? ติดต่อฝ่ายดูแลระบบ Tablestand เพื่อขอรหัสชั่วคราว",
  tempExpired: "รหัส PIN ชั่วคราวหมดอายุแล้ว ติดต่อฝ่ายดูแลระบบ Tablestand เพื่อขอรหัสใหม่",
  pinWeak: "รหัส PIN นี้เดาง่ายเกินไป หลีกเลี่ยงเลขซ้ำหรือเลขเรียง", pinSameAsTemp: "ตั้งรหัสใหม่ที่ไม่ใช่รหัสชั่วคราว",
  digitDel: "ลบตัวเลขล่าสุด", offline: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง",
  lock: "ล็อก", signOut: "ออกจากระบบ", autoLocked: "ล็อกอัตโนมัติเมื่อไม่มีการใช้งาน 10 นาที", restaurants: "ร้านอาหาร",
  addRest: "เพิ่มร้านอาหาร", restName: "ชื่อร้าน", namePh: "เช่น ครัวแม่สมศรี",
  ppOpt: "พร้อมเพย์ (ไม่บังคับ)", ppPh: "เบอร์มือถือ หรือเลขผู้เสียภาษี 13 หลัก", svc: "ค่าบริการ %", vat: "VAT %", create: "สร้างร้าน",
  welcomeHint: "สร้างร้านแรกเพื่อเริ่มใช้งาน เพิ่มร้านอื่นได้ภายหลัง",
  starterNote: "การเข้าสู่ระบบและข้อมูลร้านเชื่อมกับ API จริงแล้ว ผังโต๊ะ เมนู ออเดอร์ และบิล จะตามมาในขั้นต่อไป",
  owner: "เจ้าของร้าน", settings: "ตั้งค่า", vatLine: (v, s) => `VAT ${v}% · ค่าบริการ ${s}%`, noPP: "ยังไม่ได้ตั้งพร้อมเพย์",
};

export type Lang = "en" | "th";
export const dictionaries = { en, th };
export type T = Dict;
