require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const crypto = require("crypto");

const app = express();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : undefined
});
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const ADMIN_PHONE = normalizePhone(process.env.ADMIN_PHONE || "01115248771");

function normalizePhone(value) {
  let p = String(value || "").replace(/[^0-9+]/g, "");
  if (p.startsWith("+")) p = p.slice(1);
  if (p.startsWith("0")) p = "20" + p.slice(1);
  return p;
}
function hashCode(phone, code) {
  return crypto.createHmac("sha256", JWT_SECRET || "missing-secret").update(phone + ":" + code).digest("hex");
}
function auth(req, res, next) {
  const token = req.cookiesToken || req.headers.authorization?.replace(/^Bearer /, "");
  if (!token) return res.status(401).json({ error: "سجّل الدخول أولاً" });
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { return res.status(401).json({ error: "انتهت الجلسة، سجّل الدخول مرة أخرى" }); }
}
function admin(req, res, next) {
  if (req.user?.role !== "admin" || req.user?.phone !== ADMIN_PHONE) return res.status(403).json({ error: "هذه الصفحة للأدمن فقط" });
  next();
}
function setCookie(res, token) {
  res.cookie("kh_session", token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", maxAge: 7 * 24 * 60 * 60 * 1000 });
}
async function sendSms(phone, code) {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM) throw new Error("SMS_NOT_CONFIGURED");
  const body = new URLSearchParams({ To: "+" + phone, From: TWILIO_FROM, Body: "كود تسجيل الدخول لمتجر خالد حسن: " + code });
  const basic = Buffer.from(TWILIO_ACCOUNT_SID + ":" + TWILIO_AUTH_TOKEN).toString("base64");
  const response = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + TWILIO_ACCOUNT_SID + "/Messages.json", {
    method: "POST", headers: { Authorization: "Basic " + basic, "Content-Type": "application/x-www-form-urlencoded" }, body
  });
  if (!response.ok) throw new Error("SMS_SEND_FAILED");
}
async function sendWhatsApp(phone, message) {
  const { WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID } = process.env;
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_NUMBER_ID) return;
  try {
    await fetch("https://graph.facebook.com/" + (process.env.WHATSAPP_API_VERSION || "v22.0") + "/" + WHATSAPP_PHONE_NUMBER_ID + "/messages", {
      method: "POST",
      headers: { Authorization: "Bearer " + WHATSAPP_TOKEN, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: "text", text: { body: message } })
    });
  } catch (e) { console.error("WhatsApp notification failed"); }
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "7mb" }));
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => {
  const token = req.headers.cookie?.split(";").map(x => x.trim()).find(x => x.startsWith("kh_session="))?.split("=")[1];
  req.cookiesToken = token ? decodeURIComponent(token) : null;
  next();
});
app.use("/api/auth/send-code", rateLimit({ windowMs: 10 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false }));
app.use(express.static("public"));

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      phone TEXT PRIMARY KEY, role TEXT NOT NULL DEFAULT 'customer', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS otp_codes (
      phone TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, attempts INT NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS products (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, description TEXT DEFAULT '',
      price NUMERIC(12,2) NOT NULL, sale_unit TEXT NOT NULL DEFAULT 'piece',
      image_data TEXT, active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS orders (
      id BIGSERIAL PRIMARY KEY, order_number TEXT UNIQUE, user_phone TEXT NOT NULL REFERENCES users(phone),
      customer_name TEXT NOT NULL, address TEXT NOT NULL, notes TEXT DEFAULT '',
      items JSONB NOT NULL, total NUMERIC(12,2) NOT NULL, status TEXT NOT NULL DEFAULT 'new',
      whatsapp_opt_in BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  const count = await pool.query("SELECT COUNT(*)::int AS n FROM products");
  if (count.rows[0].n === 0) {
    await pool.query(`INSERT INTO products (name,category,description,price,sale_unit) VALUES
      ('لبن كامل الدسم','ألبان وأجبان','عبوة طازجة',32,'piece'),
      ('جبنة بيضاء','ألبان وأجبان','السعر للكيلو',200,'kg'),
      ('عيش بلدي','مخبوزات','طازج يوميًا',2,'piece'),
      ('طماطم','خضروات وفواكه','السعر للكيلو',18,'kg'),
      ('زيت طعام','مواد غذائية','عبوة 1 لتر',75,'piece'),
      ('عصير مانجو','عصائر ومشروبات','عبوة',20,'piece')`);
  }
}

app.get("/api/health", (req,res) => res.json({ ok:true, service:"khaled-hassan-store" }));
app.get("/api/products", async (req,res) => {
  try {
    const r = await pool.query("SELECT id,name,category,description,price,sale_unit,image_data FROM products WHERE active=true ORDER BY id DESC");
    res.json(r.rows);
  } catch { res.status(500).json({error:"تعذر تحميل المنتجات"}); }
});
app.post("/api/auth/send-code", async (req,res) => {
  const phone = normalizePhone(req.body.phone);
  if (!/^20?1[0125][0-9]{8}$/.test(phone)) return res.status(400).json({error:"اكتب رقم موبايل مصري صحيح"});
  const code = String(crypto.randomInt(100000, 1000000));
  try {
    await sendSms(phone, code);
    await pool.query("INSERT INTO otp_codes(phone,code_hash,expires_at,attempts) VALUES($1,$2,NOW()+INTERVAL '5 minutes',0) ON CONFLICT(phone) DO UPDATE SET code_hash=EXCLUDED.code_hash,expires_at=EXCLUDED.expires_at,attempts=0", [phone, hashCode(phone,code)]);
    res.json({ok:true,message:"تم إرسال كود التحقق إلى هاتفك"});
  } catch (e) {
    const msg = e.message === "SMS_NOT_CONFIGURED" ? "خدمة إرسال الرسائل لم تُربط بعد. يلزم إعداد مزود SMS." : "تعذر إرسال الكود الآن";
    res.status(503).json({error:msg});
  }
});
app.post("/api/auth/verify", async (req,res) => {
  const phone = normalizePhone(req.body.phone), code = String(req.body.code || "").trim();
  try {
    const r = await pool.query("SELECT * FROM otp_codes WHERE phone=$1 AND expires_at>NOW()", [phone]);
    if (!r.rows.length || r.rows[0].attempts >= 5 || r.rows[0].code_hash !== hashCode(phone,code)) {
      await pool.query("UPDATE otp_codes SET attempts=attempts+1 WHERE phone=$1", [phone]);
      return res.status(400).json({error:"الكود غير صحيح أو انتهت صلاحيته"});
    }
    await pool.query("DELETE FROM otp_codes WHERE phone=$1", [phone]);
    const role = phone === ADMIN_PHONE ? "admin" : "customer";
    await pool.query("INSERT INTO users(phone,role) VALUES($1,$2) ON CONFLICT(phone) DO UPDATE SET role=EXCLUDED.role", [phone,role]);
    const token = jwt.sign({phone,role}, JWT_SECRET, {expiresIn:"7d"});
    setCookie(res,token);
    res.json({ok:true,user:{phone,role}});
  } catch { res.status(500).json({error:"تعذر إتمام تسجيل الدخول"}); }
});
app.get("/api/auth/me", auth, (req,res) => res.json({user:req.user}));
app.post("/api/auth/logout", (req,res) => { res.clearCookie("kh_session"); res.json({ok:true}); });

app.post("/api/orders", auth, async (req,res) => {
  const { customerName, address, notes="", whatsappOptIn=false, items=[] } = req.body;
  if (!customerName?.trim() || !address?.trim() || !Array.isArray(items) || !items.length) return res.status(400).json({error:"أكمل الاسم والعنوان والسلة"});
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const normalized = []; let total = 0;
    for (const entry of items) {
      const p = await client.query("SELECT * FROM products WHERE id=$1 AND active=true", [entry.productId]);
      if (!p.rows.length) throw new Error("منتج غير متاح");
      const product = p.rows[0]; let quantity=0, grams=0, line=0, unitLabel="";
      const price = Number(product.price);
      if (product.sale_unit === "piece") {
        quantity = Math.max(1, Math.min(99, Math.floor(Number(entry.quantity)||1)));
        line = price * quantity; unitLabel = quantity + " قطعة";
      } else {
        if (entry.amountEGP !== undefined && entry.amountEGP !== null && entry.amountEGP !== "") {
          line = Math.max(1, Number(entry.amountEGP));
          const perKg = product.sale_unit === "gram" ? price * 1000 : price;
          grams = line / perKg * 1000;
        } else {
          grams = Math.max(1, Number(entry.grams)||0);
          const perKg = product.sale_unit === "gram" ? price * 1000 : price;
          line = grams / 1000 * perKg;
        }
        if (!Number.isFinite(line) || !Number.isFinite(grams) || line > 10000 || grams > 50000) throw new Error("الكمية غير صحيحة");
        unitLabel = Math.round(grams) + " جرام";
      }
      total += line;
      normalized.push({productId:product.id,name:product.name,quantity,grams:Math.round(grams),unitLabel,unitPrice:price,lineTotal:Number(line.toFixed(2))});
    }
    const inserted = await client.query(
      "INSERT INTO orders(user_phone,customer_name,address,notes,items,total,whatsapp_opt_in) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [req.user.phone,customerName.trim(),address.trim(),String(notes).slice(0,500),JSON.stringify(normalized),total,!!whatsappOptIn]
    );
    const orderNumber = "KH-" + (1000 + Number(inserted.rows[0].id));
    await client.query("UPDATE orders SET order_number=$1 WHERE id=$2",[orderNumber,inserted.rows[0].id]);
    await client.query("COMMIT");
    if (whatsappOptIn) await sendWhatsApp(req.user.phone, "تم استلام طلبك من متجر خالد حسن. رقم الطلب: " + orderNumber + " — الإجمالي: " + total.toFixed(2) + " جنيه.");
    res.json({ok:true,orderNumber,total:Number(total.toFixed(2))});
  } catch (e) {
    await client.query("ROLLBACK");
    res.status(400).json({error:e.message || "تعذر حفظ الطلب"});
  } finally { client.release(); }
});

app.get("/api/admin/products", auth, admin, async (req,res) => {
  const r = await pool.query("SELECT * FROM products ORDER BY id DESC"); res.json(r.rows);
});
app.post("/api/admin/products", auth, admin, async (req,res) => {
  const {name,category,description="",price,sale_unit="piece",image_data=null} = req.body;
  if (!name?.trim() || !category?.trim() || !(Number(price)>0) || !["piece","kg","gram"].includes(sale_unit)) return res.status(400).json({error:"راجع بيانات المنتج"});
  if (image_data && (!String(image_data).startsWith("data:image/") || image_data.length > 5_500_000)) return res.status(400).json({error:"الصورة غير صالحة أو أكبر من 4 ميجابايت"});
  const r = await pool.query("INSERT INTO products(name,category,description,price,sale_unit,image_data) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[name.trim(),category.trim(),description,image_data?String(image_data):null, Number(price),sale_unit]);
  res.json(r.rows[0]);
});
app.put("/api/admin/products/:id", auth, admin, async (req,res) => {
  const {name,category,description="",price,sale_unit="piece",image_data=null,keepImage=false} = req.body;
  if (!name?.trim() || !category?.trim() || !(Number(price)>0) || !["piece","kg","gram"].includes(sale_unit)) return res.status(400).json({error:"راجع بيانات المنتج"});
  const r = await pool.query("UPDATE products SET name=$1,category=$2,description=$3,price=$4,sale_unit=$5,image_data=CASE WHEN $6 THEN image_data ELSE $7 END WHERE id=$8 RETURNING *",[name.trim(),category.trim(),description,Number(price),sale_unit,!!keepImage,image_data,req.params.id]);
  if (!r.rows.length) return res.status(404).json({error:"المنتج غير موجود"});
  res.json(r.rows[0]);
});
app.delete("/api/admin/products/:id", auth, admin, async (req,res) => {
  await pool.query("DELETE FROM products WHERE id=$1",[req.params.id]); res.json({ok:true});
});
app.get("/api/admin/orders", auth, admin, async (req,res) => {
  const r = await pool.query("SELECT * FROM orders ORDER BY created_at DESC LIMIT 200"); res.json(r.rows);
});
app.patch("/api/admin/orders/:id/status", auth, admin, async (req,res) => {
  const allowed = ["new","preparing","delivery","delivered","cancelled"];
  if (!allowed.includes(req.body.status)) return res.status(400).json({error:"حالة غير صحيحة"});
  const r = await pool.query("UPDATE orders SET status=$1 WHERE id=$2 RETURNING *",[req.body.status,req.params.id]);
  if (!r.rows.length) return res.status(404).json({error:"الطلب غير موجود"});
  const o = r.rows[0];
  if (o.whatsapp_opt_in) await sendWhatsApp(o.user_phone,"تحديث طلبك " + o.order_number + ": " + ({new:"طلب جديد",preparing:"قيد التجهيز",delivery:"خرج للتوصيل",delivered:"تم التوصيل",cancelled:"تم إلغاء الطلب"}[o.status]));
  res.json(o);
});

app.get("/admin", (req,res) => res.sendFile(require("path").join(__dirname,"public","admin.html")));
app.get("*", (req,res) => res.sendFile(require("path").join(__dirname,"public","index.html")));
initDb().then(() => app.listen(PORT, () => console.log("Khaled Hassan Store running on " + PORT)))
  .catch(err => { console.error("Database initialization failed", err.message); process.exit(1); });