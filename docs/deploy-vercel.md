# ติดตั้ง Tablestand บน Vercel + Neon

แอปอยู่บน Vercel ฐานข้อมูลอยู่บน Neon (Singapore ทั้งคู่) ไม่ต้องดูแลเซิร์ฟเวอร์เอง
push โค้ดขึ้น GitHub แล้ว Vercel จะ deploy ให้อัตโนมัติ

> **เงื่อนไขแพ็กเกจฟรี:** Vercel Hobby อนุญาตเฉพาะการใช้ส่วนตัว ไม่ใช่เชิงพาณิชย์
> ถ้าใช้รับเงินจากลูกค้าจริง ตามเงื่อนไขต้องใช้แพ็กเกจ Pro

## สิ่งที่ต้องมี

ค่าทั้งสามนี้อยู่ใน `.env.local` บน Mac ของคุณแล้ว ดูได้ด้วย `cat .env.local` ในโฟลเดอร์โปรเจกต์

| ชื่อ | ค่า |
|---|---|
| `DATABASE_URL` | ลิงก์ Neon แบบ **pooled** (host มีคำว่า `-pooler`) |
| `PIN_PEPPER` | ต้องเป็น**ค่าเดิมเป๊ะ** ไม่อย่างนั้น PIN ทั้งหมดในฐานข้อมูลจะใช้ไม่ได้ |
| `JWT_SECRET` | ใช้ค่าเดิมได้ |

## 1. นำโปรเจกต์ขึ้น Vercel

1. ไปที่ https://vercel.com/signup → **Continue with GitHub** → เลือกแพ็กเกจ **Hobby**
2. **Add New… → Project** → เลือก repo `tablestand-pos` → **Import**
3. Framework Preset: **Next.js** (ระบบตรวจให้เอง) ส่วน Build settings ไม่ต้องแก้
4. เปิด **Environment Variables** แล้วเพิ่มทั้ง 3 ตัวจากตารางด้านบน
5. กด **Deploy** รอ 1–3 นาที จะได้ลิงก์ประมาณ `https://tablestand-pos-xxxx.vercel.app`

แอปถูกตั้งให้รันที่ **Singapore** (`vercel.json`) ใกล้ Neon แต่ละคำขอจึงเร็ว
ตรวจได้ที่ Project → **Settings → Functions → Function Region** ต้องเป็น Singapore (sin1)

## 2. สร้างบัญชีผู้ดูแล (ทำบน Mac)

คำสั่ง admin รันจาก Mac ของคุณ เชื่อมต่อ Neon ตรง ใช้ฐานข้อมูลเดียวกับที่ Vercel ใช้:

```bash
npm run admin -- create-admin you@example.com "ชื่อคุณ"
```

บรรทัดแรกต้องขึ้น `Database: ep-…neon.tech` จากนั้น:
- บันทึกรหัสผ่านที่ได้ และสแกน QR ด้วยแอปยืนยันตัวตน
- เข้า `https://<ลิงก์ของคุณ>.vercel.app/admin` เพื่อสร้างเจ้าของร้านและออก PIN
- หน้า POS อยู่ที่ `https://<ลิงก์ของคุณ>.vercel.app`

## 3. ตั้งสำรองข้อมูลทุกคืน (ฟรี ด้วย GitHub Actions)

ไฟล์ [.github/workflows/backup.yml](../.github/workflows/backup.yml) สำรองฐานข้อมูลตอน 03:15 ทุกคืน
**เข้ารหัส AES-256** ก่อนเก็บ (เพราะ repo เป็น public) และเก็บไว้ 90 วัน

1. **ลิงก์แบบ direct จาก Neon:** Neon → Connect → **ปิด Connection pooling** → คัดลอก (host **ไม่มี** `-pooler`)
   เพราะ `pg_dump` ต้องต่อฐานข้อมูลตรง ไม่ผ่าน pooler
2. **สร้าง passphrase:**
   ```bash
   openssl rand -base64 32
   ```
   **เก็บไว้ในตัวจัดการรหัสผ่าน** ถ้าหาย จะเปิดไฟล์สำรองไม่ได้
3. GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret** เพิ่ม:
   - `NEON_DATABASE_URL` = ลิงก์ direct จากข้อ 1
   - `BACKUP_PASSPHRASE` = passphrase จากข้อ 2
4. ทดสอบทันที: **Actions → Nightly database backup → Run workflow** ควรขึ้น ✓ สีเขียว
   และมีไฟล์ `tablestand-….sql.gz.gpg` ในหัวข้อ Artifacts

> GitHub หยุดงานตามเวลาใน repo public ถ้าไม่มี commit ใหม่ 60 วัน
> ถ้าได้อีเมลเตือน ให้กดเปิดใหม่ที่หน้า Actions

### กู้คืนจากไฟล์สำรอง

ติดตั้งเครื่องมือบน Mac ครั้งเดียว:
```bash
brew install gnupg postgresql@18
```

1. ดาวน์โหลดไฟล์สำรอง (Actions → เลือกรอบที่ต้องการ → Artifacts) แล้วแตก zip
2. ถอดรหัส (ระบบจะถาม passphrase):
   ```bash
   gpg -d tablestand-YYYYMMDD-HHMM.sql.gz.gpg | gunzip > backup.sql
   ```
3. สร้างฐานข้อมูลเปล่าใน Neon (Neon → **Branches → New branch** จากจุดเริ่มต้นว่าง หรือสร้าง project ใหม่)
   แล้วกู้เข้าไป ใช้ลิงก์ direct ของฐานข้อมูลใหม่:
   ```bash
   "$(brew --prefix postgresql@18)/bin/psql" "<ลิงก์ direct ของฐานข้อมูลใหม่>" -v ON_ERROR_STOP=1 -f backup.sql
   ```
4. เปลี่ยน `DATABASE_URL` ใน Vercel (และใน `.env.local`) ไปที่ฐานข้อมูลใหม่ แล้วกด **Redeploy**

## อัปเดตแอป

```bash
git push
```

Vercel build และ deploy ให้อัตโนมัติ ถ้ามี migration ใหม่ จะรันเองตอนมีคำขอแรกหลัง deploy
เมื่อหลายสำเนาเริ่มพร้อมกัน จะมีเพียงตัวเดียวที่รัน migration ตัวอื่นรอ

## แก้ปัญหา

| อาการ | สาเหตุที่พบบ่อย |
|---|---|
| ทุกหน้าขึ้น error 500 | ลืมใส่ `PIN_PEPPER` หรือ `JWT_SECRET` (แอปไม่ยอมทำงานในโหมดใช้งานจริงถ้าไม่มี) หรือ `DATABASE_URL` ผิด ดูรายละเอียดที่ Project → **Logs** |
| PIN ที่ถูกต้องขึ้นว่าผิดทุกคน | `PIN_PEPPER` ใน Vercel ไม่ตรงกับใน `.env.local` |
| ผู้ดูแลเข้าระบบไม่ได้ทั้งที่รหัสถูก | `PIN_PEPPER` ไม่ตรงกัน (กุญแจถอดรหัส 2FA มาจากค่านี้) หรือนาฬิกามือถือไม่ตรง (ให้ตั้งเวลาอัตโนมัติ) |
| ครั้งแรกของวันช้าราว 1 วินาที | ปกติ Neon แบบฟรีพักเครื่องเมื่อว่าง |
| ทุกคำขอช้า | Function Region ไม่ใช่ Singapore (ข้อ 1) |
