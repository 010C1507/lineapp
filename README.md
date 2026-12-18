# Chatra

เว็บแอปแชทแบบ real-time ที่ **login ด้วยบัญชี LINE จริง** (LINE Login) และมี **กล่องข้อความ LINE Official Account** (Messaging API) อยู่ในแอปเดียวกัน
รันทั้งระบบด้วย `docker compose` คำสั่งเดียว

> Chatra is an independent app with its own name, logo, colours and sticker set. It talks to LINE only through LINE's official, public APIs. It cannot read or send your personal LINE chats, because LINE offers no public API for that.

## ฟีเจอร์

| | |
|---|---|
| เข้าสู่ระบบ | LINE Login (OAuth 2.1 + OpenID Connect, ตรวจ state/nonce และ verify ID token กับ LINE) |
| เพื่อน | ตั้ง ID ของตัวเอง, ค้นหาด้วย ID หรือชื่อ, เพิ่ม/ลบเพื่อน, สถานะออนไลน์ |
| แชท | 1:1, กลุ่ม (สร้าง เชิญ เปลี่ยนชื่อ ออก), ตอบกลับข้อความ, ยกเลิกข้อความ (unsend), คัดลอก, ค้นหาในแชท |
| สื่อ | ส่งรูป/วิดีโอ/เสียง/ไฟล์ (กดปุ่ม ลากวาง หรือวางจาก clipboard), แผง Photos/Files, ดูรูปเต็มจอ |
| สติกเกอร์ | ชุด "Mochi" ที่วาดขึ้นเอง 12 แบบ |
| สถานะ | "Read" / "Read N" ในกลุ่ม, ตัวเลขข้อความที่ยังไม่อ่าน, "กำลังพิมพ์…", ปักหมุด, ปิดเสียง |
| แจ้งเตือน | Desktop notification + ตัวเลขบนแท็บเบราว์เซอร์ |
| โทร | โทรเสียงและวิดีโอ 1:1 ผ่าน WebRTC (เพิ่ม TURN server ได้) |
| LINE OA inbox | ข้อความที่ลูกค้าส่งหา OA เข้ามาแบบ real-time (ข้อความ รูป วิดีโอ เสียง ไฟล์ สติกเกอร์ ตำแหน่ง follow/block), ทีมงานตอบกลับผ่าน Push API ได้จากหน้าแชทเดียวกัน |

## Stack

- **web/** React + Vite + TypeScript, เสิร์ฟผ่าน nginx (proxy `/api`, `/auth`, `/files`, `/webhook`, `/socket.io`)
- **server/** Node.js + Express + Socket.IO + TypeScript
- **PostgreSQL** เก็บข้อมูล, **Redis** สำหรับ Socket.IO adapter (scale ได้หลาย instance)
- ไฟล์: Docker volume (ค่าเริ่มต้น) หรือ S3-compatible storage ใดก็ได้ (AWS S3, Cloudflare R2, SeaweedFS, MinIO)

## เริ่มใช้งานบนเครื่อง (ไม่ต้องมี LINE credentials)

```bash
cp .env.example .env        # DEV_LOGIN=true อยู่แล้ว
docker compose up -d --build
open http://localhost:8080  # ใส่ชื่อเพื่อเข้าแบบ development แล้วเปิดอีกเบราว์เซอร์เป็นอีกคน
```

## เชื่อม LINE จริง

ทั้ง LINE Login และ webhook ต้องใช้ **URL สาธารณะแบบ HTTPS** ตั้ง `PUBLIC_BASE_URL` ให้ตรงกับโดเมนนั้น
(ทดสอบจากเครื่องตัวเองได้ด้วย tunnel เช่น Cloudflare Tunnel หรือ ngrok ชี้ไปที่พอร์ต 8080)

### 1. LINE Login
1. [LINE Developers Console](https://developers.line.biz/console/) → สร้าง Provider → สร้าง channel แบบ **LINE Login** (App type: Web app)
2. แท็บ LINE Login → **Callback URL** = `https://<โดเมน>/auth/line/callback`
3. คัดลอก **Channel ID** และ **Channel secret** ใส่ `.env`:
   ```
   LINE_LOGIN_CHANNEL_ID=...
   LINE_LOGIN_CHANNEL_SECRET=...
   ```
4. Publish channel (ถ้ายังเป็น Developing จะ login ได้เฉพาะบัญชีที่เป็น tester)

### 2. LINE Official Account (Messaging API)
1. สร้าง LINE Official Account แล้วเปิดใช้ Messaging API (จะได้ channel แบบ Messaging API ใน Console)
2. แท็บ Messaging API → **Webhook URL** = `https://<โดเมน>/webhook/line` → กด Verify → เปิด **Use webhook**
3. ใน LINE Official Account Manager ปิด auto-reply / greeting ถ้าต้องการให้ทีมตอบเอง
4. ใส่ใน `.env`:
   ```
   LINE_MESSAGING_CHANNEL_SECRET=...      # แท็บ Basic settings
   LINE_MESSAGING_ACCESS_TOKEN=...        # แท็บ Messaging API > Channel access token (long-lived)
   ```
5. กำหนดว่าใครเห็นกล่อง OA: `OA_AGENTS_ALL=true` (ทุกคน) หรือ `false` + `OA_AGENT_LINE_USER_IDS=Uxxx,Uyyy`

จากนั้น `docker compose up -d` อีกครั้ง แล้วตั้ง `DEV_LOGIN=false` สำหรับ production

## Deploy บน server

```bash
git clone https://github.com/010C1507/lineapp.git && cd lineapp
cp .env.example .env   # ใส่ค่าจริง: PUBLIC_BASE_URL, JWT_SECRET (openssl rand -hex 32), POSTGRES_PASSWORD, LINE_*
docker compose up -d --build
```

วาง reverse proxy ที่ออก HTTPS (Caddy, Traefik, nginx + certbot หรือ Cloudflare) ไว้หน้า `web` ที่พอร์ต `WEB_PORT` (8080)
ตัวอย่าง Caddy: `chat.example.com { reverse_proxy localhost:8080 }`

ข้อควรรู้:
- **รูปที่ส่งหาลูกค้า OA** ต้องเป็น URL HTTPS ที่ LINE เข้าถึงได้ ถ้า `PUBLIC_BASE_URL` ไม่ใช่ https ระบบจะส่งเป็นลิงก์แทน
- **สติกเกอร์ของเรา** ส่งหาลูกค้า OA เป็นข้อความ emoji (LINE แสดงได้เฉพาะสติกเกอร์ของ LINE เอง) ส่วนสติกเกอร์ LINE ที่ลูกค้าส่งมาจะแสดงเป็น "LINE sticker"
- **การโทร** ใช้ STUN สาธารณะ ถ้าผู้ใช้อยู่หลัง NAT/firewall แบบเข้มงวด ให้ตั้ง TURN server (เช่น coturn) ใน `VITE_TURN_*` แล้ว build ใหม่
- สำรองข้อมูล: volume `pgdata` (ฐานข้อมูล) และ `uploads` (ไฟล์)

## พัฒนา

```bash
# DB + Redis
docker compose up -d db redis   # หรือใช้ Postgres/Redis ของเครื่อง
cd server && npm i && DATABASE_URL=postgres://chatra:chatra@localhost:5432/chatra DEV_LOGIN=true npm run dev
cd web && npm i && npm run dev   # http://localhost:5173
```

ทดสอบ end-to-end (41 checks: login, เพื่อน, แชท real-time, read receipt, ไฟล์, กลุ่ม, สัญญาณโทร, webhook LINE):

```bash
# .env: DEV_LOGIN=true, LINE_MESSAGING_CHANNEL_SECRET=testsecret, LINE_MESSAGING_ACCESS_TOKEN=testtoken
docker compose up -d --build
cd tests && npm i && npm run e2e
```

## ข้อจำกัด

- ไม่สามารถเห็นหรือส่งแชทส่วนตัวใน LINE ของคุณ (เพื่อน/กลุ่มใน LINE) ได้ เพราะ LINE ไม่เปิด API นี้ การ reverse-engineer โปรโตคอลของ LINE ผิดข้อตกลงและเสี่ยงโดนแบนบัญชี
- กลุ่มใน LINE ที่มี OA อยู่ (group/room events) ยังไม่รองรับ รองรับเฉพาะแชท 1:1 ระหว่างลูกค้ากับ OA
- โทรแบบกลุ่มยังไม่รองรับ (1:1 เท่านั้น)
