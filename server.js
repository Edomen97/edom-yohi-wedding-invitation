
/* ============================================================================
   EDOM & YOHI — server.js (v7)
   Focus: 1. Safe PostgreSQL migration
          9. Resend RSVP email notifications

   Existing API routes and admin functionality are preserved.
   No tables or existing records are intentionally deleted.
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
const PORT = Number(process.env.PORT || 3000);
const ADMIN_COOKIE = "ey_admin";
const WISH_STATUSES = ["pending", "approved", "rejected", "hidden"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const PNG_DATA_URL_RE = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;

for (const name of ["DATABASE_URL", "JWT_SECRET"]) {
  if (!process.env[name]) {
    console.error(`FATAL: missing environment variable ${name}`);
    process.exit(1);
  }
}

if (!process.env.ADMIN_PASSWORD && !process.env.ADMIN_PASSWORD_HASH) {
  console.warn("WARNING: Admin login is not configured.");
}

const TURNSTILE_SITE_KEY = process.env.TURNSTILE_SITE_KEY || "";
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET_KEY || "";

/* ============================================================================
   DATABASE
   ============================================================================ */

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost")
    ? false
    : { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  keepAlive: true
});

pool.on("error", (err) => {
  console.error("Idle DB client error:", err.message);
});

const query = (text, params = []) => pool.query(text, params);

/* ============================================================================
   CLOUDINARY AND RESEND
   ============================================================================ */

const cloudinaryReady = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET
);

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure: true
});

const resend = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

/* ============================================================================
   HELPERS
   ============================================================================ */

const clean = (v, max = 500) =>
  String(v ?? "").replace(CONTROL_RE, "").trim().slice(0, max);

const sha256 = (data) =>
  crypto.createHash("sha256").update(data).digest("hex");

const clientIp = (req) => req.ip || "unknown";

const ipHash = (req) =>
  sha256(`${process.env.JWT_SECRET}|${clientIp(req)}`);

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);

const escLike = (s) => s.replace(/[%_\\]/g, (m) => "\\" + m);

const toId = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const wrap = (fn) =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

const fail = (res, status, code) =>
  res.status(status).json({ error: code });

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

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function checkAdminPassword(password) {
  if (process.env.ADMIN_PASSWORD) {
    return safeEqual(password, process.env.ADMIN_PASSWORD);
  }

  if (process.env.ADMIN_PASSWORD_HASH) {
    return bcrypt.compare(password, process.env.ADMIN_PASSWORD_HASH);
  }

  return null;
}

function getPublicUrl(req) {
  if (process.env.PUBLIC_URL) {
    return process.env.PUBLIC_URL.replace(/\/+$/, "");
  }

  const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.headers.host;

  return `${proto}://${host}`;
}

function detectKind(buf) {
  if (!buf || buf.length < 12) return null;

  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) return "image/png";

  if (
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) return "image/jpeg";

  if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return "image/gif";
  }

  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) return "image/webp";

  if (
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3
  ) return "video/webm";

  if (buf.subarray(4, 8).toString("ascii") === "ftyp") {
    return "video/mp4";
  }

  return null;
}

const isPng = (buf) => detectKind(buf) === "image/png";

function uploadBuffer(buffer, options) {
  if (!cloudinaryReady) {
    throw httpError(503, "storage_unavailable");
  }

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        use_filename: false,
        unique_filename: true,
        overwrite: false,
        ...options
      },
      (err, result) => {
        if (err || !result) {
          reject(err || new Error("Cloudinary upload failed"));
        } else {
          resolve(result);
        }
      }
    );

    stream.end(buffer);
  });
}

async function verifyTurnstile(token, ip) {
  if (!TURNSTILE_SECRET) return true;
  if (!token) return false;

  try {
    const body = new URLSearchParams({
      secret: TURNSTILE_SECRET,
      response: String(token),
      remoteip: ip
    });

    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body,
        signal: AbortSignal.timeout(6000)
      }
    );

    const data = await response.json();
    return data.success === true;
  } catch (err) {
    console.warn("Turnstile verification failed:", err.message);
    return false;
  }
}

async function resolveCategory(value) {
  const slug = clean(value, 40) || "general";

  const { rowCount } = await query(
    "SELECT 1 FROM media_categories WHERE slug = $1",
    [slug]
  );

  return rowCount ? slug : null;
}

function csvCell(v) {
  if (v instanceof Date) v = v.toISOString();

  let s = v === null || v === undefined ? "" : String(v);

  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;

  return `"${s.replace(/"/g, '""')}"`;
}

function sendCsv(res, filename, headers, rows) {
  const csv = "\uFEFF" + [headers, ...rows]
    .map((r) => r.map(csvCell).join(","))
    .join("\r\n");

  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(csv);
}

/* ============================================================================
   SAFE SCHEMA MIGRATION
   ============================================================================ */

const SCHEMA_STATEMENTS = [
  {
    name: "create media_categories",
    sql: `
      CREATE TABLE IF NOT EXISTS media_categories (
        slug VARCHAR(40) PRIMARY KEY,
        name_en VARCHAR(80) NOT NULL DEFAULT 'General',
        name_am VARCHAR(80) NOT NULL DEFAULT 'አጠቃላይ',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `
  },
  {
    name: "create media",
    sql: `
      CREATE TABLE IF NOT EXISTS media (
        id SERIAL PRIMARY KEY,
        type VARCHAR(10) NOT NULL DEFAULT 'image',
        url TEXT NOT NULL DEFAULT '',
        public_id TEXT,
        caption TEXT,
        is_featured BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `
  },
  {
    name: "create rsvps",
    sql: `
      CREATE TABLE IF NOT EXISTS rsvps (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(150),
        phone VARCHAR(30),
        attending BOOLEAN NOT NULL DEFAULT FALSE,
        guests INTEGER DEFAULT 1,
        message TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `
  },
  {
    name: "create guests",
    sql: `
      CREATE TABLE IF NOT EXISTS guests (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(150),
        phone VARCHAR(30),
        invited_by VARCHAR(50) DEFAULT 'Edom & Yohi',
        notes TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `
  },
  {
    name: "create guest_wishes",
    sql: `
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
      )
    `
  },

  {
    name: "media columns",
    sql: `
      ALTER TABLE media
      ADD COLUMN IF NOT EXISTS category VARCHAR(40) NOT NULL DEFAULT 'general',
      ADD COLUMN IF NOT EXISTS caption_en TEXT,
      ADD COLUMN IF NOT EXISTS caption_am TEXT,
      ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0
    `
  },
  {
    name: "guest_wishes columns",
    sql: `
      ALTER TABLE guest_wishes
      ADD COLUMN IF NOT EXISTS signature_url TEXT,
      ADD COLUMN IF NOT EXISTS signature_public_id TEXT,
      ADD COLUMN IF NOT EXISTS status VARCHAR(12) NOT NULL DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS content_hash CHAR(64),
      ADD COLUMN IF NOT EXISTS ip_hash CHAR(64),
      ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ
    `
  },
  {
    name: "rsvps columns",
    sql: `
      ALTER TABLE rsvps
      ADD COLUMN IF NOT EXISTS email VARCHAR(150),
      ADD COLUMN IF NOT EXISTS phone VARCHAR(30),
      ADD COLUMN IF NOT EXISTS message TEXT,
      ADD COLUMN IF NOT EXISTS guests INTEGER DEFAULT 1
    `
  },
  {
    name: "guests columns",
    sql: `
      ALTER TABLE guests
      ADD COLUMN IF NOT EXISTS invited_by VARCHAR(50) DEFAULT 'Edom & Yohi',
      ADD COLUMN IF NOT EXISTS notes TEXT
    `
  },
  {
    name: "seed media_categories",
    sql: `
      INSERT INTO media_categories
        (slug, name_en, name_am, sort_order)
      VALUES
        ('general', 'General', 'አጠቃላይ', 0),
        ('engagement', 'Engagement', 'እጮኝነት', 1),
        ('ceremony', 'Ceremony', 'ሥነ ሥርዓት', 2),
        ('celebration', 'Celebration', 'በዓል', 3),
        ('family', 'Family', 'ቤተሰብ', 4),
        ('videos', 'Videos', 'ቪዲዮዎች', 5)
      ON CONFLICT (slug) DO NOTHING
    `
  },
  {
    name: "index idx_media_featured",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_media_featured
      ON media(is_featured, sort_order, created_at DESC)
    `
  },
  {
    name: "index idx_media_category",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_media_category
      ON media(category)
    `
  },
  {
    name: "index idx_wishes_status",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_wishes_status
      ON guest_wishes(status, created_at DESC)
    `
  },
  {
    name: "index idx_rsvps_created",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_rsvps_created
      ON rsvps(created_at DESC)
    `
  },
  {
    name: "index idx_guests_created",
    sql: `
      CREATE INDEX IF NOT EXISTS idx_guests_created
      ON guests(created_at DESC)
    `
  }
];

async function migrate(maxAttempts = 5) {
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let client;

    try {
      client = await pool.connect();

      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(472913)");

      for (const statement of SCHEMA_STATEMENTS) {
        try {
          await client.query(statement.sql);
          console.log(`✓ Migration: ${statement.name}`);
        } catch (err) {
          console.error(
            `Migration failed at "${statement.name}":`,
            err.message,
            "Code:",
            err.code
          );
          throw err;
        }
      }

      await client.query("COMMIT");
      console.log("Database migration completed successfully.");
      return;
    } catch (err) {
      lastError = err;

      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }

      console.error(
        `Migration attempt ${attempt}/${maxAttempts} failed:`,
        err.message,
        "Code:",
        err.code
      );

      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    } finally {
      if (client) client.release();
    }
  }

  throw lastError || new Error("Database migration failed");
}

/* ============================================================================
   EXPRESS APP AND SECURITY
   ============================================================================ */

const app = express();

app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://cdnjs.cloudflare.com",
          "https://challenges.cloudflare.com"
        ],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://fonts.googleapis.com"
        ],
        fontSrc: [
          "'self'",
          "https://fonts.gstatic.com",
          "data:"
        ],
        imgSrc: [
          "'self'",
          "data:",
          "blob:",
          "https://res.cloudinary.com",
          "https://api.qrserver.com"
        ],
        mediaSrc: [
          "'self'",
          "blob:",
          "https://res.cloudinary.com"
        ],
        frameSrc: ["https://challenges.cloudflare.com"],
        connectSrc: ["'self'", "https://challenges.cloudflare.com"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'self'"]
      }
    },
    crossOriginEmbedderPolicy: false
  })
);

app.use(express.json({ limit: "400kb" }));
app.use(cookieParser());

const limit = (windowMs, max) =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => fail(res, 429, "rate_limited")
  });

app.use("/api", limit(60 * 1000, 120));

const loginLimiter = limit(15 * 60 * 1000, 10);
const rsvpLimiter = limit(15 * 60 * 1000, 20);
const wishLimiter = limit(15 * 60 * 1000, 10);

const ALLOWED_MEDIA_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/webm",
  "video/quicktime"
]);

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 1
  },
  fileFilter: (_req, file, cb) =>
    ALLOWED_MEDIA_MIME.has(file.mimetype)
      ? cb(null, true)
      : cb(httpError(400, "file_type_invalid"))
});

const signatureUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 1024 * 1024,
    files: 1
  }
});

function signAdminToken() {
  return jwt.sign(
    { role: "admin" },
    process.env.JWT_SECRET,
    { expiresIn: "12h" }
  );
}

function requireAdmin(req, res, next) {
  const token = req.cookies[ADMIN_COOKIE];

  if (!token) return fail(res, 401, "unauthorized");

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);

    if (payload.role !== "admin") {
      throw new Error("Invalid role");
    }

    next();
  } catch {
    fail(res, 401, "session_expired");
  }
}

/* ============================================================================
   RESEND RSVP NOTIFICATION
   ============================================================================ */

async function notifyRsvp({
  name,
  email,
  phone,
  attending,
  guests,
  message,
  created
}) {
  if (!resend) {
    console.warn("RSVP email skipped: RESEND_API_KEY is missing.");
    return;
  }

  const adminEmail = clean(process.env.ADMIN_EMAIL, 150);
  const fromEmail = clean(process.env.FROM_EMAIL, 200);

  if (!adminEmail || !fromEmail) {
    console.warn("RSVP email skipped: ADMIN_EMAIL or FROM_EMAIL is missing.");
    return;
  }

  if (!EMAIL_RE.test(adminEmail)) {
    console.warn("RSVP email skipped: ADMIN_EMAIL is invalid.");
    return;
  }

  const subject = `New RSVP from ${name}`;

  const html = `
    <!doctype html>
    <html>
    <body style="margin:0;padding:30px;background:#090909;color:#eee3d0;font-family:Arial,sans-serif">
      <div style="max-width:600px;margin:auto;padding:30px;border:1px solid #8c6b22;border-radius:12px">
        <h1 style="color:#D4AF37">EDOM &amp; YOHI</h1>
        <h2>New Wedding RSVP</h2>
        <hr style="border-color:#8c6b22">
        <p><strong>Name:</strong> ${esc(name)}</p>
        <p><strong>Email:</strong> ${email ? esc(email) : "Not provided"}</p>
        <p><strong>Phone:</strong> ${phone ? esc(phone) : "Not provided"}</p>
        <p><strong>Attending:</strong> ${attending ? "Yes" : "No"}</p>
        <p><strong>Number of guests:</strong> ${Number(guests)}</p>
        <p><strong>Submitted:</strong> ${esc(new Date(created).toUTCString())}</p>
        ${
          message
            ? `<hr style="border-color:#8c6b22"><p><strong>Message:</strong></p><p style="white-space:pre-wrap">${esc(message)}</p>`
            : ""
        }
      </div>
    </body>
    </html>
  `;

  const text = [
    "EDOM & YOHI — New Wedding RSVP",
    `Name: ${name}`,
    `Email: ${email || "Not provided"}`,
    `Phone: ${phone || "Not provided"}`,
    `Attending: ${attending ? "Yes" : "No"}`,
    `Guests: ${guests}`,
    `Submitted: ${new Date(created).toUTCString()}`,
    `Message: ${message || "None"}`
  ].join("\n");

  try {
    const result = await resend.emails.send({
      from: fromEmail,
      to: [adminEmail],
      subject,
      html,
      text,
      ...(email && EMAIL_RE.test(email) ? { replyTo: email } : {})
    });

    if (result.error) {
      console.error("Resend API error:", result.error);
      return;
    }

    console.log("RSVP notification email sent:", result.data?.id || "accepted");
  } catch (err) {
    console.error("Resend notification failed:", err.message);
  }
}

/* ============================================================================
   PUBLIC API
   ============================================================================ */

app.get("/api/health", (_req, res) =>
  res.json({ ok: true, ts: Date.now() })
);

app.get("/api/ready", wrap(async (_req, res) => {
  await query("SELECT 1");
  res.json({ ok: true, ready: true, ts: Date.now() });
}));

app.get("/api/config", (req, res) =>
  res.json({
    turnstileSiteKey: TURNSTILE_SITE_KEY || null,
    publicUrl: getPublicUrl(req)
  })
);

app.get("/api/qr.svg", wrap(async (req, res) => {
  const svg = await QRCode.toString(getPublicUrl(req), {
    type: "svg",
    margin: 2,
    errorCorrectionLevel: "M"
  });

  res.type("image/svg+xml");
  res.set("Cache-Control", "public, max-age=86400");
  res.send(svg);
}));

app.get("/api/qr.png", wrap(async (req, res) => {
  const png = await QRCode.toBuffer(getPublicUrl(req), {
    type: "png",
    width: 1024,
    margin: 2,
    errorCorrectionLevel: "M"
  });

  res.type("image/png");
  res.set("Cache-Control", "public, max-age=86400");
  res.send(png);
}));

app.get("/api/media", wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT id, type, url, category, caption, caption_en, caption_am,
           is_featured, sort_order, created_at
    FROM media
    ORDER BY is_featured DESC, sort_order ASC, created_at DESC
  `);

  res.json(rows);
}));

app.get("/api/categories", wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT slug, name_en, name_am
    FROM media_categories
    ORDER BY sort_order, name_en
  `);

  res.json(rows);
}));

app.get("/api/wishes", wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT id, name, language, message, signature_url, created_at
    FROM guest_wishes
    WHERE status = 'approved'
    ORDER BY created_at DESC
    LIMIT 300
  `);

  res.json(rows);
}));

app.post(
  "/api/wishes",
  wishLimiter,
  signatureUpload.single("signature"),
  wrap(async (req, res) => {
    const body = req.body || {};

    if (clean(body.website, 200)) {
      return res.status(201).json({ ok: true, status: "pending" });
    }

    const name = clean(body.name, 80);
    const language = body.language === "am" ? "am" : "en";
    const message = clean(body.message, 500);

    let sigBuf = req.file ? req.file.buffer : null;

    if (!sigBuf && typeof body.signature === "string" && body.signature) {
      const match = PNG_DATA_URL_RE.exec(body.signature);

      if (!match) return fail(res, 400, "signature_invalid");

      sigBuf = Buffer.from(match[1], "base64");
    }

    if (name.length < 2) return fail(res, 400, "name_required");

    if (!message && !sigBuf) {
      return fail(res, 400, "wish_or_signature_required");
    }

    if (
      sigBuf &&
      (sigBuf.length > 1024 * 1024 || !isPng(sigBuf))
    ) {
      return fail(res, 400, "signature_invalid");
    }

    if (
      !(await verifyTurnstile(
        body["cf-turnstile-response"],
        clientIp(req)
      ))
    ) {
      return fail(res, 403, "turnstile_failed");
    }

    const sigHash = sigBuf ? sha256(sigBuf) : "";

    const contentHash = sha256([
      name.toLowerCase(),
      language,
      message.toLowerCase(),
      sigHash
    ].join("|"));

    const dup = await query(
      "SELECT 1 FROM guest_wishes WHERE content_hash = $1",
      [contentHash]
    );

    if (dup.rowCount) return fail(res, 409, "duplicate");

    let sig = null;

    if (sigBuf) {
      sig = await uploadBuffer(sigBuf, {
        folder: "edom-yohi-wedding/signatures",
        resource_type: "image",
        format: "png"
      });
    }

    try {
      await query(
        `INSERT INTO guest_wishes
          (name, language, message, signature_url, signature_public_id,
           content_hash, ip_hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          name,
          language,
          message || null,
          sig ? sig.secure_url : null,
          sig ? sig.public_id : null,
          contentHash,
          ipHash(req)
        ]
      );
    } catch (err) {
      if (sig) {
        await cloudinary.uploader.destroy(
          sig.public_id,
          { resource_type: "image" }
        ).catch(() => {});
      }

      if (err.code === "23505") {
        return fail(res, 409, "duplicate");
      }

      throw err;
    }

    res.status(201).json({ ok: true, status: "pending" });
  })
);

app.post("/api/rsvp", rsvpLimiter, wrap(async (req, res) => {
  const body = req.body || {};

  if (clean(body.website, 200)) {
    return res.status(201).json({ ok: true });
  }

  const name = clean(body.name, 100);
  const email = clean(body.email, 150);
  const phone = clean(body.phone, 30);
  const message = clean(body.message, 500);
  const attending = parseAttending(body.attending);

  const guests = Math.min(
    Math.max(parseInt(body.guests, 10) || 1, 1),
    10
  );

  if (name.length < 2) return fail(res, 400, "name_required");
  if (email && !EMAIL_RE.test(email)) return fail(res, 400, "email_invalid");
  if (attending === null) return fail(res, 400, "attend_required");

  if (
    !(await verifyTurnstile(
      body["cf-turnstile-response"],
      clientIp(req)
    ))
  ) {
    return fail(res, 403, "turnstile_failed");
  }

  const { rows: [row] } = await query(
    `INSERT INTO rsvps
      (name, email, phone, attending, guests, message)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, created_at`,
    [
      name,
      email || null,
      phone || null,
      attending,
      guests,
      message || null
    ]
  );

  // Email failure must never undo a successfully saved RSVP.
  notifyRsvp({
    name,
    email,
    phone,
    attending,
    guests,
    message,
    created: row.created_at
  }).catch((err) => {
    console.error("RSVP notification error:", err.message);
  });

  res.status(201).json({ ok: true });
}));

/* ============================================================================
   ADMIN API
   ============================================================================ */

app.post("/api/admin/login", loginLimiter, wrap(async (req, res) => {
  const password = String(req.body?.password ?? "");

  if (!password) return fail(res, 400, "password_required");

  const ok = await checkAdminPassword(password);

  if (ok === null) return fail(res, 500, "admin_not_configured");
  if (!ok) return fail(res, 401, "incorrect_password");

  res.cookie(ADMIN_COOKIE, signAdminToken(), {
    httpOnly: true,
    secure: req.secure || process.env.NODE_ENV === "production",
    sameSite: "strict",
    maxAge: 12 * 60 * 60 * 1000,
    path: "/"
  });

  res.json({ ok: true });
}));

app.post("/api/admin/logout", (_req, res) => {
  res.clearCookie(ADMIN_COOKIE, {
    path: "/",
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production"
  });

  res.json({ ok: true });
});

app.get("/api/admin/me", requireAdmin, (_req, res) =>
  res.json({ ok: true })
);

app.get("/api/admin/stats", requireAdmin, wrap(async (_req, res) => {
  const { rows: [s] } = await query(`
    SELECT
      (SELECT COUNT(*) FROM rsvps) AS rsvps_total,
      (SELECT COALESCE(SUM(guests), 0)
         FROM rsvps WHERE attending) AS confirmed_guests,
      (SELECT COUNT(*) FROM rsvps
         WHERE NOT attending) AS declined,
      (SELECT COUNT(*) FROM guest_wishes) AS wishes_total,
      (SELECT COUNT(*) FROM guest_wishes
         WHERE status = 'pending') AS wishes_pending,
      (SELECT COUNT(*) FROM guest_wishes
         WHERE signature_url IS NOT NULL) AS signatures_total,
      (SELECT COUNT(*) FROM media
         WHERE type = 'image') AS photos,
      (SELECT COUNT(*) FROM media
         WHERE type = 'video') AS videos
  `);

  const out = Object.fromEntries(
    Object.entries(s).map(([k, v]) => [k, Number(v)])
  );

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

  const { rows } = await query(
    `SELECT id, name, email, phone, attending, guests, message, created_at
     FROM rsvps ${where}
     ORDER BY created_at DESC`,
    params
  );

  res.json(rows);
}));

app.get("/api/admin/rsvps.csv", requireAdmin, wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT id, name, email, phone, attending, guests, message, created_at
    FROM rsvps
    ORDER BY created_at DESC
  `);

  sendCsv(
    res,
    "rsvps.csv",
    ["id", "name", "email", "phone", "attending", "guests", "message", "created_at"],
    rows.map((r) => [
      r.id,
      r.name,
      r.email,
      r.phone,
      r.attending ? "yes" : "no",
      r.guests,
      r.message,
      r.created_at
    ])
  );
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

  if (req.query.kind === "signatures") {
    where.push("signature_url IS NOT NULL");
  }

  return {
    sql: where.length ? `WHERE ${where.join(" AND ")}` : "",
    params
  };
}

app.get("/api/admin/wishes", requireAdmin, wrap(async (req, res) => {
  const f = wishFilters(req);

  const { rows } = await query(
    `SELECT id, name, language, message, signature_url, status,
            created_at, moderated_at
     FROM guest_wishes ${f.sql}
     ORDER BY created_at DESC
     LIMIT 500`,
    f.params
  );

  res.json(rows);
}));

app.get("/api/admin/wishes.csv", requireAdmin, wrap(async (req, res) => {
  const f = wishFilters(req);

  const { rows } = await query(
    `SELECT id, name, language, status, message, signature_url,
            created_at, moderated_at
     FROM guest_wishes ${f.sql}
     ORDER BY created_at DESC`,
    f.params
  );

  sendCsv(
    res,
    "guestbook.csv",
    [
      "id",
      "name",
      "language",
      "status",
      "message",
      "signature_url",
      "created_at",
      "moderated_at"
    ],
    rows.map((r) => [
      r.id,
      r.name,
      r.language,
      r.status,
      r.message,
      r.signature_url,
      r.created_at,
      r.moderated_at
    ])
  );
}));

app.patch("/api/admin/wishes/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);

  if (!id) return fail(res, 400, "invalid_id");

  const status = req.body?.status;

  if (!WISH_STATUSES.includes(status)) {
    return fail(res, 400, "invalid_status");
  }

  const { rowCount } = await query(
    `UPDATE guest_wishes
     SET status = $1, moderated_at = NOW()
     WHERE id = $2`,
    [status, id]
  );

  if (!rowCount) return fail(res, 404, "not_found");

  res.json({ ok: true });
}));

app.delete("/api/admin/wishes/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);

  if (!id) return fail(res, 400, "invalid_id");

  const { rows: [row] } = await query(
    "SELECT signature_public_id FROM guest_wishes WHERE id = $1",
    [id]
  );

  if (!row) return fail(res, 404, "not_found");

  if (row.signature_public_id && cloudinaryReady) {
    await cloudinary.uploader.destroy(
      row.signature_public_id,
      { resource_type: "image" }
    ).catch((err) => {
      console.warn("Cloudinary warning:", err.message);
    });
  }

  await query("DELETE FROM guest_wishes WHERE id = $1", [id]);

  res.json({ ok: true });
}));

app.post(
  "/api/admin/media",
  requireAdmin,
  mediaUpload.single("file"),
  wrap(async (req, res) => {
    const file = req.file;

    if (!file) return fail(res, 400, "file_required");

    const kind = detectKind(file.buffer);

    if (!kind) return fail(res, 400, "file_type_invalid");

    const type = kind.startsWith("video/") ? "video" : "image";
    const category = await resolveCategory(req.body?.category);

    if (!category) return fail(res, 400, "invalid_category");

    const captionEn = clean(req.body?.caption_en, 200) || null;
    const captionAm = clean(req.body?.caption_am, 200) || null;

    const result = await uploadBuffer(file.buffer, {
      folder: "edom-yohi-wedding/gallery",
      resource_type: type
    });

    try {
      const { rows: [row] } = await query(
        `INSERT INTO media
          (type, url, public_id, category, caption, caption_en, caption_am)
         VALUES ($1, $2, $3, $4, $5, $5, $6)
         RETURNING id, type, url, category, caption_en, caption_am,
                   is_featured, sort_order`,
        [
          type,
          result.secure_url,
          result.public_id,
          category,
          captionEn,
          captionAm
        ]
      );

      res.status(201).json(row);
    } catch (err) {
      await cloudinary.uploader.destroy(
        result.public_id,
        { resource_type: type }
      ).catch(() => {});

      throw err;
    }
  })
);

app.patch("/api/admin/media/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);

  if (!id) return fail(res, 400, "invalid_id");

  const b = req.body || {};
  const fields = {};

  if ("caption_en" in b) {
    fields.caption_en = clean(b.caption_en, 200) || null;
  }

  if ("caption_am" in b) {
    fields.caption_am = clean(b.caption_am, 200) || null;
  }

  if ("category" in b) {
    const category = await resolveCategory(b.category);

    if (!category) return fail(res, 400, "invalid_category");

    fields.category = category;
  }

  if ("sort_order" in b) {
    const n = Number(b.sort_order);

    if (!Number.isInteger(n) || n < -10000 || n > 10000) {
      return fail(res, 400, "invalid_sort_order");
    }

    fields.sort_order = n;
  }

  const keys = Object.keys(fields);

  if (!keys.length) return fail(res, 400, "nothing_to_update");

  const sets = keys.map((k, i) => `${k} = $${i + 1}`);
  const params = [...keys.map((k) => fields[k]), id];

  const { rowCount } = await query(
    `UPDATE media SET ${sets.join(", ")} WHERE id = $${params.length}`,
    params
  );

  if (!rowCount) return fail(res, 404, "not_found");

  res.json({ ok: true });
}));

app.patch("/api/admin/media/:id/feature", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);

  if (!id) return fail(res, 400, "invalid_id");

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const { rowCount } = await client.query(
      "UPDATE media SET is_featured = TRUE WHERE id = $1",
      [id]
    );

    if (!rowCount) {
      await client.query("ROLLBACK");
      return fail(res, 404, "not_found");
    }

    await client.query(
      "UPDATE media SET is_featured = FALSE WHERE id <> $1",
      [id]
    );

    await client.query("COMMIT");

    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}));

app.delete("/api/admin/media/:id", requireAdmin, wrap(async (req, res) => {
  const id = toId(req.params.id);

  if (!id) return fail(res, 400, "invalid_id");

  const { rows: [row] } = await query(
    "SELECT public_id, type FROM media WHERE id = $1",
    [id]
  );

  if (!row) return fail(res, 404, "not_found");

  if (row.public_id && cloudinaryReady) {
    await cloudinary.uploader.destroy(
      row.public_id,
      { resource_type: row.type }
    ).catch((err) => {
      console.warn("Cloudinary warning:", err.message);
    });
  }

  await query("DELETE FROM media WHERE id = $1", [id]);

  res.json({ ok: true });
}));

app.post("/api/admin/categories", requireAdmin, wrap(async (req, res) => {
  const slug = clean(req.body?.slug, 40).toLowerCase();
  const nameEn = clean(req.body?.name_en, 80);
  const nameAm = clean(req.body?.name_am, 80) || nameEn;

  if (!/^[a-z0-9-]{2,40}$/.test(slug) || nameEn.length < 2) {
    return fail(res, 400, "invalid_category");
  }

  const { rowCount } = await query(
    `INSERT INTO media_categories
      (slug, name_en, name_am, sort_order)
     VALUES (
       $1, $2, $3,
       (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM media_categories)
     )
     ON CONFLICT (slug) DO NOTHING`,
    [slug, nameEn, nameAm]
  );

  if (!rowCount) return fail(res, 409, "duplicate");

  res.status(201).json({ ok: true });
}));

app.get("/api/admin/guests", requireAdmin, wrap(async (_req, res) => {
  const { rows } = await query(`
    SELECT id, name, email, phone, invited_by, notes, created_at
    FROM guests
    ORDER BY created_at DESC
  `);

  res.json(rows);
}));

app.post("/api/admin/guests", requireAdmin, wrap(async (req, res) => {
  const name = clean(req.body?.name, 100);

  if (name.length < 2) return fail(res, 400, "name_required");

  const { rows } = await query(
    `INSERT INTO guests (name, email, phone, notes)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, phone, notes`,
    [
      name,
      clean(req.body?.email, 150) || null,
      clean(req.body?.phone, 30) || null,
      clean(req.body?.notes, 300) || null
    ]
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
   STATIC PAGES, FALLBACKS, ERRORS
   ============================================================================ */

app.use(express.static(PUBLIC_DIR, { index: "index.html" }));

app.get("/admin", (_req, res) =>
  res.sendFile(path.join(PUBLIC_DIR, "admin.html"))
);

app.use("/api", (_req, res) =>
  fail(res, 404, "not_found")
);

app.use((err, _req, res, _next) => {
  if (err.type === "entity.parse.failed") {
    return fail(res, 400, "bad_json");
  }

  if (err.type === "entity.too.large") {
    return fail(res, 413, "payload_too_large");
  }

  if (err.code === "LIMIT_FILE_SIZE") {
    return fail(res, 413, "file_too_large");
  }

  if (err instanceof multer.MulterError) {
    return fail(res, 400, "upload_failed");
  }

  if (err.expose && err.status) {
    return fail(res, err.status, err.code);
  }

  console.error("Unhandled error:", err);

  return fail(res, 500, "server_error");
});

app.use((_req, res) =>
  res.status(404).send("Not found")
);

/* ============================================================================
   START SERVER AFTER SUCCESSFUL MIGRATION
   ============================================================================ */

let server;

async function start() {
  console.log("Running database migration...");

  await migrate();

  server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`EDOM & YOHI running on port ${PORT}`);
    console.log(`Cloudinary: ${cloudinaryReady ? "enabled" : "disabled"}`);
    console.log(`Resend: ${resend ? "enabled" : "disabled"}`);
    console.log(`Turnstile: ${TURNSTILE_SECRET ? "enabled" : "disabled"}`);
  });
}

async function shutdown(signal) {
  console.log(`Received ${signal}. Shutting down...`);

  if (server) {
    server.close();
  }

  await pool.end().catch((err) => {
    console.error("Database shutdown error:", err.message);
  });

  process.exit(0);
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

start().catch((err) => {
  console.error("FATAL: database migration or server startup failed:", {
    message: err.message,
    code: err.code,
    detail: err.detail,
    constraint: err.constraint,
    table: err.table,
    column: err.column
  });

  process.exit(1);
});
