/* ============================================================================
EDOM & YOHI — server.js (v5 — explicit homepage/admin routes + public dir checks)
============================================================================ */

import "dotenv/config";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import fs from "fs";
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
const INDEX_FILE = path.join(PUBLIC_DIR, "index.html");
const ADMIN_FILE = path.join(PUBLIC_DIR, "admin.html");
const PORT = process.env.PORT || 3000;
const ADMIN_COOKIE = "ey_admin";
const WISH_STATUSES = ["pending", "approved", "rejected", "hidden"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

for (const name of ["DATABASE_URL", "JWT_SECRET"]) {
  if (!process.env[name]) {
    console.error(`FATAL: missing environment variable ${name}`);
    process.exit(1);
  }
}
if (!process.env.ADMIN_PASSWORD_HASH) {
  console.warn("WARNING: ADMIN_PASSWORD_HASH not set — admin login will fail.");
}

/* ---------- STARTUP: verify static files exist (logs only, never exposes paths to clients) ---------- */
function logStaticFiles() {
  console.log(`Static directory: ${PUBLIC_DIR}`);
  if (!fs.existsSync(PUBLIC_DIR)) {
    console.error("ERROR: public/ directory does not exist. Homepage will return 404.");
    return;
  }
  const entries = fs.readdirSync(PUBLIC_DIR);
  console.log(`public/ contains: ${entries.join(", ") || "(empty)"}`);
  if (!fs.existsSync(INDEX_FILE)) console.error("ERROR: public/index.html is missing. Homepage will return 404.");
  if (!fs.existsSync(ADMIN_FILE)) console.warn("WARNING: public/admin.html is missing. /admin will return 404.");
}
logStaticFiles();

const TURNSTILE_SITE_KEY = process.env.TURNSTILE_SITE_KEY || "";
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET_KEY || "";

/* ---------- DATABASE ---------- */
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost") ? false : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
});
pool.on("error", (err) => console.error("Idle DB client error:", err.message));
const query = (text, params) => pool.query(text, params);

/* ---------- CLOUDINARY ---------- */
const cloudinaryReady = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET
);
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true,
});

const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

/* ---------- HELPERS ---------- */
const clean = (v, max) => String(v ?? "").replace(CONTROL_RE, "").trim().slice(0, max);
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const clientIp = (req) => req.ip || "unknown";
const ipHash = (req) => sha256(`${process.env.JWT_SECRET}|${clientIp(req)}`);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const escLike = (s) => s.replace(/[%_\\]/g, (m) => "\\" + m);
const toId = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const fail = (res, status, code) => res.status(status).json({ error: code });
function httpError(status, code) {
  const err = new Error(code);
  err.status = status;
  err.code = code;
  err.expose = true;
  return err;
}
function parseAttending(v) {
  if (v === true || v === "yes" || v === "true") return true;
  if (v === false || v === "no" || v === "false") return false;
  return null;
}

function getPublicUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL;
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return `${proto}://${host}`;
}

function detectKind(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return "video/webm";
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") return "video/mp4";
  return null;
}
const isPng = (buf) => detectKind(buf) === "image/png";

function uploadBuffer(buffer, options) {
  if (!cloudinaryReady) throw httpError(503, "storage_unavailable");
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { use_filename: false, unique_filename: true, overwrite: false, ...options },
      (err, result) => (err || !result ? reject(err || new Error("Cloudinary upload failed")) : resolve(result))
    );
    stream.end(buffer);
  });
}

async function verifyTurnstile(token, ip) {
  if (!TURNSTILE_SECRET) return true;
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret: TURNSTILE_SECRET, response: String(token), remoteip: ip });
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(6000),
    });
    const data = await r.json();
    return data.success === true;
  } catch (err) {
    console.warn("Turnstile verification failed:", err.message);
    return false;
  }
}

async function resolveCategory(value) {
  const slug = clean(value, 40) || "general";
  const { rowCount } = await query("SELECT 1 FROM media_categories WHERE slug = $1", [slug]);
  return rowCount ? slug : null;
}

function csvCell(v) {
  if (v instanceof Date) v = v.toISOString();
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
function sendCsv(res, filename, headers, rows) {
  const csv = "\uFEFF" + [headers, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(csv);
}

/* ============================================================================
SCHEMA — split into individual statements so each runs independently
Order matters: CREATE TABLE → ALTER TABLE → INSERT → CREATE INDEX
============================================================================ */
const SCHEMA_STATEMENTS = [
  // 1. Tables (safe for fresh DBs)
  { name: "create media_categories", sql: `
    CREATE TABLE IF NOT EXISTS media_categories (
      slug VARCHAR(40) PRIMARY KEY,
      name_en VARCHAR(80) NOT NULL,
      name_am VARCHAR(80) NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );` },
  { name: "create media", sql: `
    CREATE TABLE IF NOT EXISTS media (
      id SERIAL PRIMARY KEY,
      type VARCHAR(10) NOT NULL CHECK (type IN ('image','video')),
      url TEXT NOT NULL,
      public_id TEXT,
      caption TEXT,
      is_featured BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );` },
  { name: "create rsvps", sql: `
    CREATE TABLE IF NOT EXISTS rsvps (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(150),
      phone VARCHAR(30),
      attending BOOLEAN NOT NULL,
      guests INTEGER DEFAULT 1,
      message TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );` },
  { name: "create guests", sql: `
    CREATE TABLE IF NOT EXISTS guests (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(150),
      phone VARCHAR(30),
      invited_by VARCHAR(50) DEFAULT 'Edom & Yohi',
      notes TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );` },
  { name: "create guest_wishes", sql: `
    CREATE TABLE IF NOT EXISTS guest_wishes (
      id SERIAL PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      language VARCHAR(2) NOT NULL DEFAULT 'en',
      message TEXT,
      signature_url TEXT,
      signature_public_id TEXT,
      status VARCHAR(12) NOT NULL DEFAULT 'pending',
      content_hash CHAR(64),
      ip_hash CHAR(64),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      moderated_at TIMESTAMPTZ
    );` },

  // 2. Backfill columns that may be missing on existing tables
  { name: "media.add category", sql: `ALTER TABLE media ADD COLUMN IF NOT EXISTS category VARCHAR(40) NOT NULL DEFAULT 'general';` },
  { name: "media.add caption_en", sql: `ALTER TABLE media ADD COLUMN IF NOT EXISTS caption_en TEXT;` },
  { name: "media.add caption_am", sql: `ALTER TABLE media ADD COLUMN IF NOT EXISTS caption_am TEXT;` },
  { name: "media.add sort_order", sql: `ALTER TABLE media ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;` },

  { name: "guest_wishes.add signature_url", sql: `ALTER TABLE guest_wishes ADD COLUMN IF NOT EXISTS signature_url TEXT;` },
  { name: "guest_wishes.add signature_public_id", sql: `ALTER TABLE guest_wishes ADD COLUMN IF NOT EXISTS signature_public_id TEXT;` },
  { name: "guest_wishes.add status", sql: `ALTER TABLE guest_wishes ADD COLUMN IF NOT EXISTS status VARCHAR(12) NOT NULL DEFAULT 'pending';` },
  { name: "guest_wishes.add content_hash", sql: `ALTER TABLE guest_wishes ADD COLUMN IF NOT EXISTS content_hash CHAR(64);` },
  { name: "guest_wishes.add ip_hash", sql: `ALTER TABLE guest_wishes ADD COLUMN IF NOT EXISTS ip_hash CHAR(64);` },
  { name: "guest_wishes.add moderated_at", sql: `ALTER TABLE guest_wishes ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ;` },

  { name: "rsvps.add email", sql: `ALTER TABLE rsvps ADD COLUMN IF NOT EXISTS email VARCHAR(150);` },
  { name: "rsvps.add phone", sql: `ALTER TABLE rsvps ADD COLUMN IF NOT EXISTS phone VARCHAR(30);` },
  { name: "rsvps.add message", sql: `ALTER TABLE rsvps ADD COLUMN IF NOT EXISTS message TEXT;` },
  { name: "rsvps.add guests", sql: `ALTER TABLE rsvps ADD COLUMN IF NOT EXISTS guests INTEGER DEFAULT 1;` },

  { name: "guests.add invited_by", sql: `ALTER TABLE guests ADD COLUMN IF NOT EXISTS invited_by VARCHAR(50) DEFAULT 'Edom & Yohi';` },
  { name: "guests.add notes", sql: `ALTER TABLE guests ADD COLUMN IF NOT EXISTS notes TEXT;` },

  // 3. Seed default categories (idempotent)
  { name: "seed media_categories", sql: `
    INSERT INTO media_categories (slug, name_en, name_am, sort_order) VALUES
      ('general',     'General',     'አጠቃላይ',      0),
      ('engagement',  'Engagement',  'እጮኝነት',       1),
      ('ceremony',    'Ceremony',    'ሥነ ሥርዓት',     2),
      ('celebration', 'Celebration', 'በዓል',          3),
      ('family',      'Family',      'ቤተሰብ',        4),
      ('videos',      'Videos',      'ቪዲዮዎች',       5)
    ON CONFLICT (slug) DO NOTHING;` },

  // 4. Indexes (AFTER all columns exist)
  { name: "index idx_media_featured", sql: `CREATE INDEX IF NOT EXISTS idx_media_featured ON media(is_featured, sort_order, created_at DESC);` },
  { name: "index idx_media_category", sql: `CREATE INDEX IF NOT EXISTS idx_media_category ON media(category);` },
  { name: "index idx_wishes_status", sql: `CREATE INDEX IF NOT EXISTS idx_wishes_status ON guest_wishes(status, created_at DESC);` },
  { name: "index idx_rsvps_created", sql: `CREATE INDEX IF NOT EXISTS idx_rsvps_created ON rsvps(created_at DESC);` },
  { name: "index idx_guests_created", sql: `CREATE INDEX IF NOT EXISTS idx_guests_created ON guests(created_at DESC);` },
];

/* ============================================================================
APP + SECURITY
============================================================================ */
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
        frameSrc: ["https://challenges.cloudflare.com"],
        connectSrc: ["'self'", "https://challenges.cloudflare.com"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());

const limit = (windowMs, max) =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => fail(res, 429, "rate_limited"),
  });
const apiLimiter = limit(60 * 1000, 120);
const loginLimiter = limit(15 * 60 * 1000, 10);
const rsvpLimiter = limit(15 * 60 * 1000, 20);
const wishLimiter = limit(15 * 60 * 1000, 10);
app.use("/api", apiLimiter);

const ALLOWED_MEDIA_MIME = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/webm", "video/quicktime",
]);
const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) =>
    ALLOWED_MEDIA_MIME.has(file.mimetype) ? cb(null, true) : cb(httpError(400, "file_type_invalid")),
});
const signatureUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024, files: 1 },
});

function signAdminToken() {
  return jwt.sign({ role: "admin" }, process.env.JWT_SECRET, { expiresIn: "12h" });
}
function requireAdmin(req, res, next) {
  const token = req.cookies[ADMIN_COOKIE];
  if (!token) return fail(res, 401, "unauthorized");
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "admin") throw new Error("bad role");
    next();
  } catch {
    fail(res, 401, "session_expired");
  }
}

/* ============================================================================
PAGES — explicit routes so "/" and "/admin" never depend on static lookup
============================================================================ */
function servePage(file, label) {
  return (req, res, next) => {
    if (!fs.existsSync(file)) {
      console.error(`${label} requested but missing at ${file}`);
      return res.status(404).type("text/plain").send(`${label} not found on server. Check that the file is committed under public/.`);
    }
    res.sendFile(file, (err) => {
      if (err) {
        console.error(`Failed to send ${label}:`, err.message);
        if (!res.headersSent) next(err);
      }
    });
  };
}

app.get("/", servePage(INDEX_FILE, "index.html"));
app.get("/admin", servePage(ADMIN_FILE, "admin.html"));

/* ============================================================================
PUBLIC API
============================================================================ */
app.get("/api/health", (_req, res) => res.json({ ok: true, ts: Date.now() }));
app.get("/api/ready", (_req, res) => res.json({ ok: true, ready: true, ts: Date.now() }));

app.get("/api/config", (req, res) =>
  res.json({ turnstileSiteKey: TURNSTILE_SITE_KEY || null, publicUrl: getPublicUrl(req) })
);

app.get("/api/qr.svg", wrap(async (req, res) => {
  const svg = await QRCode.toString(getPublicUrl(req), { type: "svg", margin: 2, errorCorrectionLevel: "M" });
  res.type("image/svg+xml");
  res.set("Cache-Control", "public, max-age=86400");
  res.send(svg);
}));

app.get("/api/qr.png", wrap(async (req, res) => {
  const png = await QRCode.toBuffer(getPublicUrl(req), { type: "png", width: 1024, margin: 2, errorCorrectionLevel: "M" });
  res.type("image/png");
  res.set("Cache-Control", "public, max-age=86400");
  res.send(png);
}));

app.get("/api/media", wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT id, type, url, category, caption, caption_en, caption_am, is_featured, sort_order, created_at
    FROM media
    ORDER BY is_featured DESC, sort_order ASC, created_at DESC`);
  res.json(rows);
}));

app.get("/api/categories", wrap(async (_req, res) => {
  const { rows } = await query("SELECT slug, name_en, name_am FROM media_categories ORDER BY sort_order, name_en");
  res.json(rows);
}));

app.get("/api/wishes", wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT id, name, language, message, signature_url, created_at
    FROM guest_wishes WHERE status = 'approved'
    ORDER BY created_at DESC LIMIT 300`);
  res.json(rows);
}));

app.post("/api/wishes", wishLimiter, signatureUpload.single("signature"), wrap(async (req, res) => {
  const body = req.body || {};
  if (clean(body.website, 200)) return res.status(201).json({ ok: true, status: "pending" });

  const name = clean(body.name, 80);
  const language = body.language === "am" ? "am" : "en";
  const message = clean(body.message, 500);
  const file = req.file;

  if (name.length < 2) return fail(res, 400, "name_required");
  if (!message && !file) return fail(res, 400, "wish_or_signature_required");
  if (file && (file.size > 1024 * 1024 || !isPng(file.buffer))) return fail(res, 400, "signature_invalid");
  if (!(await verifyTurnstile(body["cf-turnstile-response"], clientIp(req)))) return fail(res, 403, "turnstile_failed");

  const sigHash = file ? sha256(file.buffer) : "";
  const contentHash = sha256([name.toLowerCase(), language, message.toLowerCase(), sigHash].join("|"));
  const dup = await query("SELECT 1 FROM guest_wishes WHERE content_hash = $1", [contentHash]);
  if (dup.rowCount) return fail(res, 409, "duplicate");

  let sig = null;
  if (file) {
    sig = await uploadBuffer(file.buffer, {
      folder: "edom-yohi-wedding/signatures",
      resource_type: "image",
      format: "png",
    });
  }

  try {
    await query(`
      INSERT INTO guest_wishes (name, language, message, signature_url, signature_public_id, content_hash, ip_hash)
      VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [name, language, message || null, sig ? sig.secure_url : null, sig ? sig.public_id : null, contentHash, ipHash(req)]
    );
  } catch (err) {
    if (sig) await cloudinary.uploader.destroy(sig.public_id, { resource_type: "image" }).catch(() => {});
    if (err.code === "23505") return fail(res, 409, "duplicate");
    throw err;
  }
  res.status(201).json({ ok: true, status: "pending" });
}));

app.post("/api/rsvp", rsvpLimiter, wrap(async (req, res) => {
  const body = req.body || {};
  if (clean(body.website, 200)) return res.status(201).json({ ok: true });

  const name = clean(body.name, 100);
  const email = clean(body.email, 150);
  const phone = clean(body.phone, 30);
  const message = clean(body.message, 500);
  const attending = parseAttending(body.attending);
  const guests = Math.min(Math.max(parseInt(body.guests, 10) || 1, 1), 10);

  if (name.length < 2) return fail(res, 400, "name_required");
  if (email && !EMAIL_RE.test(email)) return fail(res, 400, "email_invalid");
  if (attending === null) return fail(res, 400, "attend_required");
  if (!(await verifyTurnstile(body["cf-turnstile-response"], clientIp(req)))) return fail(res, 403, "turnstile_failed");

  const { rows: [row] } = await query(`
    INSERT INTO rsvps (name, email, phone, attending, guests, message)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
    [name, email || null, phone || null, attending, guests, message || null]
  );

  notifyRsvp({ name, email, phone, attending, guests, message, created: row.created_at }).catch((err) =>
    console.warn("RSVP email skipped:", err.message)
  );
  res.status(201).json({ ok: true });
}));

async function notifyRsvp({ name, email, phone, attending, guests, message, created }) {
  if (!resend || !process.env.ADMIN_EMAIL || !process.env.FROM_EMAIL) return;
  const { error } = await resend.emails.send({
    from: process.env.FROM_EMAIL,
    to: process.env.ADMIN_EMAIL,
    subject: `New RSVP from ${name}`,
    html: `
      <div style="font-family:Georgia,serif;background:#0a0a0a;color:#EDE3D0;padding:32px;border-radius:12px">
        <h2 style="color:#D4AF37">New RSVP for EDOM &amp; Yohi</h2>
        <p><strong>Name:</strong> ${esc(name)}</p>
        <p><strong>Email:</strong> ${email ? esc(email) : "—"}</p>
        <p><strong>Phone:</strong> ${phone ? esc(phone) : "—"}</p>
        <p><strong>Attending:</strong> ${attending ? "Yes" : "No"}</p>
        <p><strong>Guests:</strong> ${guests}</p>
        <p><strong>Date:</strong> ${new Date(created).toUTCString()}</p>
        ${message ? `<hr style="border-color:#333"><p style="white-space:pre-wrap">${esc(message)}</p>` : ""}
      </div>`,
  });
  if (error) console.warn("Resend error:", error.message || error);
}

/* ============================================================================
ADMIN API
============================================================================ */
app.post("/api/admin/login", loginLimiter, wrap(async (req, res) => {
  const password = String(req.body?.password ?? "");
  if (!password) return fail(res, 400, "password_required");
  if (!process.env.ADMIN_PASSWORD_HASH) return fail(res, 500, "admin_not_configured");
  const ok = await bcrypt.compare(password, process.env.ADMIN_PASSWORD_HASH);
  if (!ok) return fail(res, 401, "incorrect_password");
  res.cookie(ADMIN_COOKIE, signAdminToken(), {
    httpOnly: true,
    secure: req.secure,
    sameSite: "strict",
    maxAge: 12 * 60 * 60 * 1000,
    path: "/",
  });
  res.json({ ok: true });
}));

app.post("/api/admin/logout", (_req, res) => {
  res.clearCookie(ADMIN_COOKIE, { path: "/" });
  res.json({ ok: true });
});

app.get("/api/admin/me", requireAdmin, (_req, res) => res.json({ ok: true }));

app.get("/api/admin/stats", requireAdmin, wrap(async (_req, res) => {
  const { rows: [s] } = await query(`
    SELECT
    (SELECT COUNT(*) FROM rsvps) AS rsvps_total,
    (SELECT COALESCE(SUM(guests), 0) FROM rsvps WHERE attending) AS confirmed_guests,
    (SELECT COUNT(*) FROM rsvps WHERE NOT attending) AS declined,
    (SELECT COUNT(*) FROM guest_wishes) AS wishes_total,
    (SELECT COUNT(*) FROM guest_wishes WHERE status = 'pending') AS wishes_pending,
    (SELECT COUNT(*) FROM guest_wishes WHERE signature_url IS NOT NULL) AS signatures_total,
    (SELECT COUNT(*) FROM media WHERE type = 'image') AS photos,
    (SELECT COUNT(*) FROM media WHERE type = 'video') AS videos`);
  const out = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Number(v)]));
  out.visitors = null;
  res.json(out);
}));

app.get("/api/admin/rsvps", requireAdmin, wrap(async (req, res) => {
  const q = clean(req.query.q, 100);
  const params = [];
  let where = "";
  if (q) {
    params.push(`%${escLike(q)}%`);
    where = "WHERE name ILIKE $1 OR email ILIKE $1 OR phone ILIKE $1";
  }
  const { rows } = await query(`
    SELECT id, name, email, phone, attending, guests, message, created_at
    FROM rsvps ${where} ORDER BY created_at DESC`,
    params
  );
  res.json(rows);
}));

app.get("/api/admin/rsvps.csv", requireAdmin, wrap(async (_req, res) => {
  const { rows } = await query(
    "SELECT id, name, email, phone, attending, guests, message, created_at FROM rsvps ORDER BY created_at DESC"
  );
  sendCsv(res, "rsvps.csv",
    ["id", "name", "email", "phone", "attending", "guests", "message", "created_at"],
    rows.map((r) => [r.id, r.name, r.email, r.phone, r.attending ? "yes" : "no", r.guests, r.message, r.created_at]));
}));

app.delete("/api/admin/rsvps/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) return fail(res, 400, "invalid_id");
  await query("DELETE FROM rsvps WHERE id = $1", [id]);
  res.json({ ok: true });
}));

function wishFilters(req) {
  const where = [];
  const params = [];
  if (WISH_STATUSES.includes(req.query.status)) {
    params.push(req.query.status);
    where.push(`status = $${params.length}`);
  }
  if (req.query.kind === "signatures") where.push("signature_url IS NOT NULL");
  return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

app.get("/api/admin/wishes", requireAdmin, wrap(async (req, res) => {
  const f = wishFilters(req);
  const { rows } = await query(`
    SELECT id, name, language, message, signature_url, status, created_at, moderated_at
    FROM guest_wishes ${f.sql} ORDER BY created_at DESC LIMIT 500`,
    f.params
  );
  res.json(rows);
}));

app.get("/api/admin/wishes.csv", requireAdmin, wrap(async (req, res) => {
  const f = wishFilters(req);
  const { rows } = await query(`
    SELECT id, name, language, status, message, signature_url, created_at, moderated_at
    FROM guest_wishes ${f.sql} ORDER BY created_at DESC`,
    f.params
  );
  sendCsv(res, "guestbook.csv",
    ["id", "name", "language", "status", "message", "signature_url", "created_at", "moderated_at"],
    rows.map((r) => [r.id, r.name, r.language, r.status, r.message, r.signature_url, r.created_at, r.moderated_at]));
}));

app.patch("/api/admin/wishes/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) return fail(res, 400, "invalid_id");
  const status = req.body?.status;
  if (!WISH_STATUSES.includes(status)) return fail(res, 400, "invalid_status");
  const { rowCount } = await query(
    "UPDATE guest_wishes SET status = $1, moderated_at = NOW() WHERE id = $2",
    [status, id]
  );
  if (!rowCount) return fail(res, 404, "not_found");
  res.json({ ok: true });
}));

app.delete("/api/admin/wishes/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) return fail(res, 400, "invalid_id");
  const { rows: [row] } = await query("SELECT signature_public_id FROM guest_wishes WHERE id = $1", [id]);
  if (!row) return fail(res, 404, "not_found");
  if (row.signature_public_id && cloudinaryReady) {
    await cloudinary.uploader.destroy(row.signature_public_id, { resource_type: "image" })
      .catch((err) => console.warn("Cloudinary warning:", err.message));
  }
  await query("DELETE FROM guest_wishes WHERE id = $1", [id]);
  res.json({ ok: true });
}));

app.post("/api/admin/media", requireAdmin, mediaUpload.single("file"), wrap(async (req, res) => {
  const file = req.file;
  if (!file) return fail(res, 400, "file_required");
  const kind = detectKind(file.buffer);
  if (!kind) return fail(res, 400, "file_type_invalid");
  const type = kind.startsWith("video/") ? "video" : "image";
  const category = await resolveCategory(req.body?.category);
  if (!category) return fail(res, 400, "invalid_category");
  const captionEn = clean(req.body?.caption_en, 200) || null;
  const captionAm = clean(req.body?.caption_am, 200) || null;

  const result = await uploadBuffer(file.buffer, { folder: "edom-yohi-wedding/gallery", resource_type: type });
  const { rows: [row] } = await query(`
    INSERT INTO media (type, url, public_id, category, caption, caption_en, caption_am)
    VALUES ($1, $2, $3, $4, $5, $5, $6)
    RETURNING id, type, url, category, caption_en, caption_am, is_featured, sort_order, created_at`,
    [type, result.secure_url, result.public_id, category, captionEn, captionAm]
  );
  res.status(201).json(row);
}));

app.patch("/api/admin/media/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) return fail(res, 400, "invalid_id");
  const b = req.body || {};
  const fields = {};
  if ("caption_en" in b) fields.caption_en = clean(b.caption_en, 200) || null;
  if ("caption_am" in b) fields.caption_am = clean(b.caption_am, 200) || null;
  if ("category" in b) {
    const c = await resolveCategory(b.category);
    if (!c) return fail(res, 400, "invalid_category");
    fields.category = c;
  }
  if ("sort_order" in b) {
    const n = Number(b.sort_order);
    if (!Number.isInteger(n) || n < -10000 || n > 10000) return fail(res, 400, "invalid_sort_order");
    fields.sort_order = n;
  }
  const keys = Object.keys(fields);
  if (!keys.length) return fail(res, 400, "nothing_to_update");
  const sets = keys.map((k, i) => `${k} = $${i + 1}`);
  const params = [...keys.map((k) => fields[k]), id];
  const { rowCount } = await query(`UPDATE media SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
  if (!rowCount) return fail(res, 404, "not_found");
  res.json({ ok: true });
}));

app.patch("/api/admin/media/:id/feature", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) return fail(res, 400, "invalid_id");
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const { rowCount } = await c.query("UPDATE media SET is_featured = TRUE WHERE id = $1", [id]);
    if (!rowCount) {
      await c.query("ROLLBACK");
      return fail(res, 404, "not_found");
    }
    await c.query("UPDATE media SET is_featured = FALSE WHERE id <> $1", [id]);
    await c.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}));

app.delete("/api/admin/media/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) return fail(res, 400, "invalid_id");
  const { rows: [row] } = await query("SELECT public_id, type FROM media WHERE id = $1", [id]);
  if (!row) return fail(res, 404, "not_found");
  if (row.public_id && cloudinaryReady) {
    await cloudinary.uploader.destroy(row.public_id, { resource_type: row.type })
      .catch((err) => console.warn("Cloudinary warning:", err.message));
  }
  await query("DELETE FROM media WHERE id = $1", [id]);
  res.json({ ok: true });
}));

app.post("/api/admin/categories", requireAdmin, wrap(async (req, res) => {
  const slug = clean(req.body?.slug, 40).toLowerCase();
  const nameEn = clean(req.body?.name_en, 80);
  const nameAm = clean(req.body?.name_am, 80) || nameEn;
  if (!/^[a-z0-9-]{2,40}$/.test(slug) || nameEn.length < 2) return fail(res, 400, "invalid_category");
  const { rowCount } = await query(`
    INSERT INTO media_categories (slug, name_en, name_am, sort_order)
    VALUES ($1, $2, $3, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM media_categories))
    ON CONFLICT (slug) DO NOTHING`,
    [slug, nameEn, nameAm]
  );
  if (!rowCount) return fail(res, 409, "duplicate");
  res.status(201).json({ ok: true });
}));

app.get("/api/admin/guests", requireAdmin, wrap(async (_req, res) => {
  const { rows } = await query(
    "SELECT id, name, email, phone, invited_by, notes, created_at FROM guests ORDER BY created_at DESC"
  );
  res.json(rows);
}));

app.post("/api/admin/guests", requireAdmin, wrap(async (req, res) => {
  const name = clean(req.body?.name, 100);
  if (name.length < 2) return fail(res, 400, "name_required");
  const { rows } = await query(
    "INSERT INTO guests (name, email, phone, notes) VALUES ($1, $2, $3, $4) RETURNING id, name, email, phone, notes",
    [name, clean(req.body?.email, 150) || null, clean(req.body?.phone, 30) || null, clean(req.body?.notes, 300) || null]
  );
  res.status(201).json(rows[0]);
}));

app.delete("/api/admin/guests/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);
  if (!id) return fail(res, 400, "invalid_id");
  await query("DELETE FROM guests WHERE id = $1", [id]);
  res.json({ ok: true });
}));

/* ============================================================================
STATIC ASSETS, FALLBACKS, ERRORS
============================================================================ */
app.use(express.static(PUBLIC_DIR, { index: "index.html" }));
app.use("/api", (_req, res) => fail(res, 404, "not_found"));

app.use((err, _req, res, _next) => {
  if (err.type === "entity.parse.failed") return fail(res, 400, "bad_json");
  if (err.type === "entity.too.large") return fail(res, 413, "payload_too_large");
  if (err.code === "LIMIT_FILE_SIZE") return fail(res, 413, "file_too_large");
  if (err instanceof multer.MulterError) return fail(res, 400, "upload_failed");
  if (err.expose && err.status) return fail(res, err.status, err.code);
  console.error("Unhandled error:", err);
  return fail(res, 500, "server_error");
});

app.use((_req, res) => res.status(404).type("text/plain").send("Not found"));

/* ============================================================================
MIGRATION — runs each statement separately, logs which one fails
============================================================================ */
async function migrate(maxAttempts = 10) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const client = await pool.connect().catch((e) => { lastErr = e; return null; });
    if (!client) {
      console.warn(`Attempt ${attempt}/${maxAttempts} connect failed: ${lastErr?.message}`);
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(472913)");
      for (const stmt of SCHEMA_STATEMENTS) {
        try {
          await client.query(stmt.sql);
          console.log(`  ✓ ${stmt.name}`);
        } catch (stmtErr) {
          console.error(`  ✗ ${stmt.name}: ${stmtErr.message}`);
          throw stmtErr;
        }
      }
      await client.query("COMMIT");
      console.log(`Database schema verified (attempt ${attempt}/${maxAttempts})`);
      return;
    } catch (err) {
      lastErr = err;
      await client.query("ROLLBACK").catch(() => {});
      console.warn(`Attempt ${attempt}/${maxAttempts} failed: ${err.message}. Retrying in 3s…`);
      await new Promise((r) => setTimeout(r, 3000));
    } finally {
      client.release();
    }
  }
  throw lastErr || new Error("Migration failed after all attempts");
}

console.log("⏳ Running database migration...");
migrate()
  .then(() => {
    const server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`🚀 EDOM & YOHI running on port ${PORT}`);
      console.log(`   Cloudinary: ${cloudinaryReady ? "enabled" : "disabled"}`);
      console.log(`   Resend:     ${resend ? "enabled" : "disabled"}`);
      console.log(`   Turnstile:  ${TURNSTILE_SECRET ? "enabled" : "disabled"}`);
    });
    const shutdown = () => {
      console.log("Shutting down gracefully...");
      server.close(() => pool.end().then(() => process.exit(0)));
      setTimeout(() => process.exit(1), 15000).unref();
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  })
  .catch((err) => {
    console.error("❌ FATAL: database migration failed:", err.message);
    process.exit(1);
  });