# ติดตั้ง Tablestand บน Oracle Cloud (ฟรี)

ได้เครื่องเซิร์ฟเวอร์ Linux ฟรีหนึ่งเครื่อง แอป ฐานข้อมูล Postgres และ HTTPS รันอยู่บนเครื่องนั้นทั้งหมดผ่าน Docker
ใช้เวลาประมาณ 30–45 นาที ส่วนใหญ่เป็นการสมัครและสร้างเครื่อง

## 1. สมัคร Oracle Cloud (ทำเอง)

1. ไปที่ https://www.oracle.com/cloud/free/ แล้วกด **Start for free**
2. กรอกข้อมูล และยืนยันตัวตนด้วยบัตรเครดิต (ไม่ถูกเก็บเงิน ถ้าใช้แค่ส่วนที่ฟรี)
3. **Home region: เลือก Singapore** (ใกล้ไทยที่สุด) **เลือกได้ครั้งเดียว เปลี่ยนทีหลังไม่ได้**
4. รออีเมลยืนยันว่าบัญชีพร้อม อาจใช้เวลาตั้งแต่ไม่กี่นาทีถึงหลายชั่วโมง

> แนะนำ: เมื่อบัญชีพร้อมแล้ว อัปเกรดเป็น **Pay As You Go** (Billing → Upgrade) ยังไม่เสียเงินถ้าใช้ไม่เกินส่วนฟรี
> และป้องกันไม่ให้ Oracle เรียกคืนเครื่องฟรีที่ "ว่างเกินไป"

## 2. สร้างเครื่อง

Menu → **Compute → Instances → Create instance**

| ช่อง | เลือก |
|---|---|
| Name | `tablestand` |
| Image | **Canonical Ubuntu 24.04** |
| Shape | **Ampere → VM.Standard.A1.Flex**: 2 OCPU, 12 GB memory (อยู่ในโควตาฟรี) |
| Networking | ใช้ค่าที่สร้างให้ใหม่ และติ๊ก **Assign a public IPv4 address** |
| SSH keys | **Generate a key pair for me** → กด **Save private key** (ได้ไฟล์ `ssh-key-….key`) |

กด **Create** รอจนสถานะเป็น **Running** แล้วจด **Public IP address**

> ถ้าเจอ **"Out of capacity"** แปลว่าเครื่อง ARM ฟรีใน region นั้นเต็มชั่วคราว ลองใหม่อีกครั้งภายหลัง
> หรือลองเปลี่ยน Availability domain

## 3. เปิด port 80 และ 443 ในหน้า Oracle

หน้าเครื่อง → **Subnet** (ลิงก์ในส่วน Primary VNIC) → **Security Lists** → **Default Security List** → **Add Ingress Rules**:

| Source CIDR | IP Protocol | Destination Port Range |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |

(ไฟร์วอลล์ในตัวเครื่อง สคริปต์ในขั้นที่ 5 เปิดให้อัตโนมัติ)

## 4. ชื่อโดเมนฟรี

1. ไปที่ https://www.duckdns.org แล้วเข้าสู่ระบบ (ด้วย Google หรือ GitHub)
2. ตั้งชื่อ เช่น `kruamalee` → ได้ `kruamalee.duckdns.org`
3. ใส่ **Public IP** ของเครื่อง Oracle ในช่อง current ip แล้วกด **update ip**

## 5. ติดตั้งด้วยคำสั่งเดียว

บน Mac ของคุณ เปิด Terminal:

```bash
chmod 600 ~/Downloads/ssh-key-*.key
ssh -i ~/Downloads/ssh-key-*.key ubuntu@<Public IP>
```

เมื่อเข้าเครื่องได้แล้ว (ขึ้น `ubuntu@tablestand:~$`) รัน โดยเปลี่ยนเป็นโดเมนของคุณ:

```bash
curl -fsSL https://raw.githubusercontent.com/tewpanuwich/tablestand-pos/main/deploy/oracle-setup.sh | bash -s -- kruamalee.duckdns.org
```

สคริปต์จะ:
1. ติดตั้ง Docker
2. เปิด port 80/443 ในไฟร์วอลล์ของเครื่อง
3. ดาวน์โหลดโค้ด
4. สร้างไฟล์ `.env` พร้อมรหัสลับใหม่ทั้งหมด (รหัสผ่านฐานข้อมูล, `JWT_SECRET`, `PIN_PEPPER`)
5. build และเปิด Postgres + แอป + Caddy (HTTPS อัตโนมัติ)
6. ตั้งสำรองฐานข้อมูลทุกคืนเวลา 03:15

ครั้งแรกใช้เวลาประมาณ 5–10 นาที

**สำรองไฟล์ `.env` ทันที** โดยเปิดดู:
```bash
cat ~/tablestand-pos/.env
```
แล้วเก็บไว้ในตัวจัดการรหัสผ่าน ถ้าเครื่องหายแล้วไม่มี `PIN_PEPPER` จะตรวจ PIN ไม่ได้อีก

## 6. สร้างบัญชีผู้ดูแล

ยังอยู่ในเครื่อง Oracle:

```bash
cd ~/tablestand-pos && docker compose run --rm admin create-admin you@example.com "ชื่อคุณ"
```

ได้รหัสผ่าน (บันทึกไว้) และ QR (สแกนด้วย Google Authenticator / 1Password) แล้วเข้า:

- หน้าผู้ดูแล: `https://kruamalee.duckdns.org/admin` → สร้างเจ้าของร้าน ได้ PIN ชั่วคราว
- หน้า POS: `https://kruamalee.duckdns.org` → เจ้าของร้านเข้าด้วยเบอร์ + PIN ชั่วคราว แล้วตั้ง PIN ของตัวเอง

> ถ้าคำสั่ง `docker` ขึ้น "permission denied" ให้ออกจาก SSH (`exit`) แล้วเข้าใหม่ หรือใส่ `sudo` ข้างหน้า

## อัปเดตเป็นโค้ดล่าสุด

หลัง push โค้ดใหม่ขึ้น GitHub เข้าเครื่องแล้วรัน:

```bash
cd ~/tablestand-pos && ./deploy/oracle-setup.sh
```

สคริปต์จะไม่แตะ `.env` และฐานข้อมูล การเปลี่ยนโครงสร้างตาราง (migration) จะรันเองตอนแอปเริ่ม

## สำรองข้อมูล

- ไฟล์สำรองอยู่ใน `~/tablestand-pos/backups/` เก็บย้อนหลัง 30 วัน แต่**อยู่ในเครื่องเดียวกัน** ถ้าเครื่องหาย ไฟล์ก็หายด้วย
- **สำเนานอกเครื่อง (แนะนำ):** ติดตั้ง `rclone` แล้วตั้งค่า Google Drive ชื่อ `gdrive` ครั้งเดียว:
  ```bash
  sudo apt-get install -y rclone && rclone config
  ```
  `deploy/backup.sh` จะคัดลอกขึ้น Drive ให้ทุกคืน
- **ทดลองกู้คืนอย่างน้อยหนึ่งครั้ง** เพื่อให้มั่นใจว่าไฟล์สำรองใช้ได้จริง

## คำสั่งที่ใช้บ่อย (ในโฟลเดอร์ `~/tablestand-pos`)

| ต้องการ | คำสั่ง |
|---|---|
| ดูสถานะ | `docker compose ps` |
| ดู log ของแอป | `docker compose logs -f app` |
| รีสตาร์ต | `docker compose restart app` |
| ออก PIN ชั่วคราวใหม่ | `docker compose run --rm admin new-pin 08xxxxxxxx` (หรือทำในหน้า /admin) |
| ลืมรหัสผ่าน/2FA ผู้ดูแล | `docker compose run --rm admin reset-admin you@example.com` |
| สำรองฐานข้อมูลเดี๋ยวนี้ | `./deploy/backup.sh` |

**ห้ามใช้** `docker compose down -v` เพราะ `-v` ลบฐานข้อมูลทั้งหมด (`docker compose down` เฉย ๆ ปลอดภัย)

## แก้ปัญหา

| อาการ | สาเหตุที่พบบ่อย |
|---|---|
| เปิดเว็บไม่ได้เลย (timeout) | ยังไม่ได้เปิด port 80/443 ใน Security List (ขั้นที่ 3) หรือ DuckDNS ยังชี้ IP ผิด |
| ขึ้นคำเตือนใบรับรอง HTTPS | Caddy ยังขอใบรับรองไม่สำเร็จ ดูสาเหตุได้ใน `docker compose logs caddy` ส่วนใหญ่เพราะโดเมนยังไม่ชี้มาที่เครื่อง |
| build ล้มเหลวเพราะหน่วยความจำไม่พอ | ใช้เครื่องรุ่นเล็ก (1 GB) สคริปต์เพิ่ม swap ให้แล้ว ถ้ายังไม่พอให้ใช้เครื่อง Ampere A1 |
| เครื่องหายไปเอง | Oracle เรียกคืนเครื่องฟรีที่ว่าง ให้อัปเกรดเป็น Pay As You Go (ขั้นที่ 1) |
