/* ============================================================================
   EDOM & YOHI — server.js (Complete API Backend)
   ============================================================================ */

import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import pg from "pg";
import QRCode from "qrcode";
import { v2 as cloudinary } from "cloudinary";
import { Resend } from "resend";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = process.env.PORT || 3000;

/* ---------- ENVIRONMENT VARIABLES ---------- */
const requiredEnv = ["DATABASE_URL", "JWT_SECRET"];
for (const name of requiredEnv) {
  if (!process.env[name]) {
    console.error(`FATAL: missing environment variable ${name}`);
    process.exit(1);
  }
}

/* ---------- DATABASE (PostgreSQL / Neon) ---------- */
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
});

/* ---------- EXTERNAL SERVICES ---------- */
const cloudinaryReady = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET
);
if (cloudinaryReady) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

/* ---------- APP SETUP & SECURITY ---------- */
const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://challenges.cloudflare.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:", "https://res.cloudinary.com"],
        mediaSrc: ["'self'", "blob:", "https://res.cloudinary.com"],
        connectSrc: ["'self'", "https://challenges.cloudflare.com"],
        objectSrc: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

/* ---------- HELPER FUNCTIONS ---------- */
const clean = (v, max) => String(v ?? "").trim().slice(0, max);
const getPublicUrl = (req) => {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL;
  const proto = req.headers["x-forwarded-proto"] || "https";
  return `${proto}://${req.headers.host}`;
};

/* ---------- DATABASE SCHEMA & MIGRATION ---------- */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS media_categories (
  slug VARCHAR(40) PRIMARY KEY, name_en VARCHAR(80) NOT NULL, name_am VARCHAR(80) NOT NULL, sort_order INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS media (
  id SERIAL PRIMARY KEY, type VARCHAR(10) CHECK (type IN ('image','video')), url TEXT NOT NULL, public_id TEXT,
  category VARCHAR(40) DEFAULT 'general', caption TEXT, caption_en TEXT, caption_am TEXT,
  is_featured BOOLEAN DEFAULT FALSE, sort_order INTEGER DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS rsvps (
  id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL, email VARCHAR(150), phone VARCHAR(30),
  attending BOOLEAN NOT NULL, guests INTEGER DEFAULT 1, message TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS guest_wishes (
  id SERIAL PRIMARY KEY, name VARCHAR(80) NOT NULL, language VARCHAR(2) DEFAULT 'en',
  message TEXT, signature_url TEXT, signature_public_id TEXT, status VARCHAR(12) DEFAULT 'pending',
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS guests (
  id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL, email VARCHAR(150), phone VARCHAR(30), notes TEXT, created_at TIMESTAMPTZ DEFAULT NOW()
);
INSERT INTO media_categories (slug, name_en, name_am, sort_order) VALUES
  ('general', 'General', 'አጠቃላይ', 0), ('engagement', 'Engagement', 'እጮኝነት', 1),
  ('ceremony', 'Ceremony', 'ሥነ ሥርዓት', 2), ('family', 'Family', 'ቤተሰብ', 3)
ON CONFLICT (slug) DO NOTHING;
`;

async function migrate() {
  console.log("⏳ Running database migration...");
  try {
    const client = await pool.connect();
    await client.query(SCHEMA);
    client.release();
    console.log("✅ Database ready");
    return true;
  } catch (err) {
    console.error("❌ DB Error:", err.message);
    return false;
  }
}

/* ============================================================================
   PUBLIC API ROUTES (For index.html)
   ============================================================================ */
app.get("/api/media", async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM media ORDER BY is_featured DESC, created_at DESC");
    res.json(rows);
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

app.get("/api/wishes", async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT id, name, language, message, signature_url, created_at FROM guest_wishes WHERE status = 'approved' ORDER BY created_at DESC");
    res.json(rows);
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

app.post("/api/wishes", async (req, res) => {
  try {
    const { name, language, message } = req.body;
    if (!name || name.length < 2) return res.status(400).json({ error: "Name required" });
    await pool.query(
      "INSERT INTO guest_wishes (name, language, message, status) VALUES ($1, $2, $3, 'pending')",
      [clean(name, 80), language === 'am' ? 'am' : 'en', clean(message, 500)]
    );
    res.status(201).json({ ok: true, status: "pending" });
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

app.post("/api/rsvp", async (req, res) => {
  try {
    const { name, email, phone, attending, guests, message } = req.body;
    if (!name || name.length < 2) return res.status(400).json({ error: "Name required" });
    if (typeof attending !== 'boolean') return res.status(400).json({ error: "Attending required" });
    await pool.query(
      "INSERT INTO rsvps (name, email, phone, attending, guests, message) VALUES ($1, $2, $3, $4, $5, $6)",
      [clean(name, 100), clean(email, 150), clean(phone, 30), attending, Math.min(Math.max(guests, 1), 10), clean(message, 500)]
    );
    res.status(201).json({ ok: true });
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

/* ============================================================================
   ADMIN API ROUTES (For admin.html)
   ============================================================================ */
const ADMIN_COOKIE = "ey_admin";

app.post("/api/admin/login", async (req, res) => {
  try {
    const { password } = req.body;
    if (!password) return res.status(400).json({ error: "Password required" });
    if (!process.env.ADMIN_PASSWORD_HASH) return res.status(500).json({ error: "Admin not configured" });
    const ok = await bcrypt.compare(password, process.env.ADMIN_PASSWORD_HASH);
    if (!ok) return res.status(401).json({ error: "Incorrect password" });
    const token = jwt.sign({ role: "admin" }, process.env.JWT_SECRET, { expiresIn: "12h" });
    res.cookie(ADMIN_COOKIE, token, { httpOnly: true, secure: true, sameSite: "strict", maxAge: 43200000 });
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: "Server error" }); }
});

app.post("/api/admin/logout", (req, res) => {
  res.clearCookie(ADMIN_COOKIE);
  res.json({ ok: true });
});

const requireAdmin = (req, res, next) => {
  const token = req.cookies[ADMIN_COOKIE];
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch { res.status(401).json({ error: "Invalid token" }); }
};

app.get("/api/admin/me", requireAdmin, (req, res) => res.json({ ok: true }));

app.get("/api/admin/stats", requireAdmin, async (req, res) => {
  try {
    const rsvps = await pool.query("SELECT COUNT(*) FROM rsvps");
    const wishes = await pool.query("SELECT COUNT(*) FROM guest_wishes");
    res.json({ rsvps_total: parseInt(rsvps.rows[0].count), wishes_total: parseInt(wishes.rows[0].count) });
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

app.get("/api/admin/rsvps", requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM rsvps ORDER BY created_at DESC");
    res.json(rows);
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

app.get("/api/admin/wishes", requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM guest_wishes ORDER BY created_at DESC");
    res.json(rows);
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

app.get("/api/admin/guests", requireAdmin, async (req, res) => {
  try {
    const { rows } = await pool.query("SELECT * FROM guests ORDER BY created_at DESC");
    res.json(rows);
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

app.post("/api/admin/guests", requireAdmin, async (req, res) => {
  try {
    const { name, email, phone, notes } = req.body;
    await pool.query("INSERT INTO guests (name, email, phone, notes) VALUES ($1,$2,$3,$4)", [name, email, phone, notes]);
    res.status(201).json({ ok: true });
  } catch (err) { res.status(500).json({ error: "Database error" }); }
});

/* ============================================================================
   STATIC FILES & FALLBACKS
   ============================================================================ */
app.use(express.static(PUBLIC_DIR, { index: "index.html" }));

app.get("/admin", (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, "admin.html"));
});

app.use("/api", (req, res) => res.status(404).json({ error: "API route not found" }));

/* ============================================================================
   START SERVER
   ============================================================================ */
migrate().then((success) => {
  if (!success) {
    console.warn("⚠️ Server started but DB connection failed. API routes may not work.");
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`🚀 EDOM & YOHI running on port ${PORT}`);
  });
});
