/* EDOM & YOHI — public site: bilingual (English / Amharic) */
(() => {
  "use strict";

  /* Countdown target. CONFIRM the Gregorian date: 2029-05-28 is a Thursday, not Monday. */
  const TARGET = new Date("2029-05-28T10:00:00+03:00").getTime();
  const LANG_KEY = "ey_lang";
  const $ = (s) => document.querySelector(s);

  /* [English, Amharic] */
  const T = {
    doc_title: ["EDOM & Yohi — Wedding Invitation", "ኤዶም እና ዮሂ — የሰርግ ግብዣ"],
    nav_story: ["Our Story", "ታሪካችን"],
    nav_details: ["Details", "ዝርዝሮች"],
    nav_gallery: ["Gallery", "ጋለሪ"],
    nav_guestbook: ["Guestbook", "የእንግዶች መጽሐፍ"],
    nav_rsvp: ["RSVP", "ምላሽ"],
    nav_qr: ["QR Code", "QR ኮድ"],
    kicker_wedding: ["The Wedding Celebration Of", "የሰርግ በዓል"],
    tagline: ["Two Hearts. One Promise. One Beautiful Forever.", "ሁለት ልቦች። አንድ ቃል ኪዳን። አንድ ውብ ዘላለም።"],
    cd_days: ["Days", "ቀናት"],
    cd_hours: ["Hours", "ሰዓታት"],
    cd_minutes: ["Minutes", "ደቂቃዎች"],
    cd_seconds: ["Seconds", "ሰከንዶች"],
    cta_rsvp: ["RSVP Now", "አሁኑኑ ምላሽ ይስጡ"],
    story_kicker: ["From Edom to Yohi", "ከኤዶም ለዮሂ"],
    story_title: ["Our Love Story", "የፍቅራችን ታሪክ"],
    letter_1: [
      "Yohi, you are not just someone I chose to walk beside. You are the woman who makes my future feel beautiful and my heart feel at home. Your smile is a blessing in my life, your presence is my happiness, and your place in my heart is one that nobody else could ever take.",
      "ዮሂ፣ አብሬ ለመራመድ የመረጥኩት ሰው ብቻ አይደለሽም። የወደፊቴን ውብ የምታደርጊ፣ ልቤንም ቤት የምታደርጊ ሴት ነሽ። ፈገግታሽ በሕይወቴ በረከት ነው፤ መገኘትሽ ደስታዬ ነው፤ በልቤ ያለሽ ቦታ ማንም ሊወስደው የማይችል ነው።",
    ],
    letter_2: [
      "I do not promise a perfect life, but I promise to stand beside you, respect you, protect our dreams, pray with you, and choose you through every season of life.",
      "ፍጹም ሕይወት እንደምሰጥሽ ቃል አልገባም፤ ነገር ግን ከጎንሽ እንደምቆም፣ እንደማከብርሽ፣ ህልማችንን እንደምጠብቅ፣ ከአንቺ ጋር እንደምጸልይ፣ እና በሕይወት ወቅቶች ሁሉ እንደምመርጥሽ ቃል እገባለሁ።",
    ],
    letter_3: [
      "You are my Yohi, my special person, my future wife, and the woman with whom I want to build a beautiful family.",
      "አንቺ የኔ ዮሂ፣ ልዩ ሰዬ፣ የወደፊት ሚስቴ ነሽ፤ ውብ ቤተሰብ ልመሠርትብሽ የምፈልገው ሴት ነሽ።",
    ],
    letter_sig: ["— Edom", "— ኤዶም"],
    verse_kicker: ["The Word That Guides Us", "የምንመራበት ቃል"],
    verse_title: ["Our Bible Verse", "የመጽሐፍ ቅዱስ ጥቅስ"],
    verse_1_ref: ["1 Corinthians 13:4–7", "1 ቆሮንቶስ 13:4–7 (እንግሊዝኛ ጽሑፍ)"],
    verse_2_ref: ["Ecclesiastes 4:9", "መክብብ 4:9 (እንግሊዝኛ ጽሑፍ)"],
    details_kicker: ["The Celebration", "የሰርጉ ዝግጅት"],
    details_title: ["When & Where", "መቼ እና የት"],
    label_date: ["Date", "ቀን"],
    date_value: ["28 Ginbot 2029", "28 ግንቦት 2029"],
    date_sub: ["Monday · 10:00 AM", "ሰኞ · 10:00 AM"],
    label_venue: ["Venue", "ቦታ"],
    venue_value: ["Hawassa Apostolic Church", "ሀዋሳ አፖስቶሊክ ቤተ ክርስቲያን"],
    venue_sub: ["Hawassa, Ethiopia", "ሀዋሳ፣ ኢትዮጵያ"],
    open_maps: ["Open in Maps →", "በካርታ ክፈት →"],
    gallery_kicker: ["Our Moments", "ትዝታዎቻችን"],
    gallery_title: ["Photo & Video Gallery", "የፎቶ እና ቪዲዮ ጋለሪ"],
    filter_all: ["All", "ሁሉም"],
    gallery_empty: ["Photos coming soon", "ፎቶዎች በቅርቡ ይጨመራሉ"],
    gb_kicker: ["Leave a Blessing", "ቡራኬ ይስጡ"],
    gb_title: ["Guestbook", "የእንግዶች መጽሐፍ"],
    gb_sub: ["Your wishes appear here once the couple has approved them.", "ምኞትዎ ጥንዶቹ ካጸደቁት በኋላ እዚህ ይታያል።"],
    gb_name: ["Your name *", "ስምዎ *"],
    gb_lang: ["Message language", "የመልዕክት ቋንቋ"],
    gb_message: ["Your wishes", "ምኞትዎ"],
    gb_sig_label: ["Digital signature (optional)", "ዲጂታል ፊርማ (ከተፈለገ)"],
    gb_sig_hint: ["Sign with your finger or mouse", "በጣትዎ ወይም በመዳፊት ይፈርሙ"],
    gb_clear: ["Clear", "አጽዳ"],
    gb_submit: ["Send wishes", "ምኞት ላክ"],
    gb_empty: ["No approved wishes yet.", "እስካሁን የጸደቁ ምኞቶች የሉም።"],
    gb_pending_ok: ["Thank you! Your wish is waiting for approval.", "እናመሰግናለን! ምኞትዎ ከመጽደቁ በፊት ይጠብቃል።"],
    rsvp_kicker: ["Be Our Guest", "እንግዳችን ይሁኑ"],
    rsvp_title: ["RSVP", "ምላሽ"],
    rsvp_sub: ["Please let us know if you can join us", "ለመገኘት መቻልዎን ያሳውቁን"],
    rsvp_name: ["Full name *", "ሙሉ ስም *"],
    rsvp_email: ["Email", "ኢሜይል"],
    rsvp_phone: ["Phone", "ስልክ"],
    rsvp_attend: ["Will you attend? *", "ይገኛሉ? *"],
    rsvp_select: ["Select…", "ይምረጡ…"],
    rsvp_yes: ["Yes, I will attend", "አዎ፣ እገኛለሁ"],
    rsvp_no: ["No, I cannot attend", "አልገኝም"],
    rsvp_guests: ["Number of guests (including you)", "የእንግዶች ብዛት (እርስዎን ጨምሮ)"],
    rsvp_msg: ["Message (optional)", "መልዕክት (ከተፈለገ)"],
    rsvp_send: ["Send RSVP", "ምላሽ ላክ"],
    rsvp_ok: ["Thank you! Your RSVP has been received.", "እናመሰግናለን! ምላሽዎ ተቀባይነት አግኝቷል።"],
    sending: ["Sending…", "በመላክ ላይ…"],
    qr_kicker: ["Share the Invitation", "ግብዣውን ያጋሩ"],
    qr_title: ["Scan to Open", "ለመክፈት ይቃኙ"],
    qr_png: ["Download PNG", "PNG አውርድ"],
    qr_svg: ["Download SVG", "SVG አውርድ"],
    qr_print: ["Print", "ለማተም"],
    footer_love: ["With love", "በፍቅር"],
    footer_place: ["Hawassa", "ሀዋሳ"],
    err_name_required: ["Please enter your name.", "እባክዎ ስምዎን ያስገቡ።"],
    err_wish_or_signature_required: ["Please write a message or add your signature.", "እባክዎ መልዕክት ይጻፉ ወይም ፊርማ ያስቀምጡ።"],
    err_attend_required: ["Please select whether you will attend.", "እባክዎ ይገኙ እንደሆነ ይምረጡ።"],
    err_email_invalid: ["Please enter a valid email address.", "እባክዎ ትክክለኛ ኢሜይል ያስገቡ።"],
    err_signature_invalid: ["The signature could not be saved. Please draw it again.", "ፊርማው ሊቀመጥ አልቻለም። እባክዎ እንደገና ይሳሉ።"],
    err_turnstile_failed: ["Please complete the security check and try again.", "እባክዎ የደህንነት ማረጋገጫውን ጨርሰው እንደገና ይሞክሩ።"],
    err_rate_limited: ["Too many attempts. Please wait a few minutes.", "ብዙ ሙከራዎች ተደርገዋል። ጥቂት ደቂቃዎች ይጠብቁ።"],
    err_duplicate: ["This message was already received.", "ይህ መልዕክት ቀድሞ ደርሷል።"],
    err_file_too_large: ["The signature file is too large.", "የፊርማው ፋይል በጣም ትልቅ ነው።"],
    err_storage_unavailable: ["Storage is temporarily unavailable. Please try again later.", "ማከማቻው ለጊዜው አይሰራም። ቆይተው እንደገና ይሞክሩ።"],
    err_server_error: ["Something went wrong. Please try again.", "ችግር ተፈጥሯል። እባክዎ እንደገና ይሞክሩ።"],
  };

  let lang = initialLang();
  let siteKey = null;
  const ts = {};
  let media = [];
  let categories = [];
  let wishes = [];
  let activeCat = "all";
  let imgItems = [];
  let lbIndex = 0;

  function initialLang() {
    const q = new URLSearchParams(location.search).get("lang");
    if (q === "am" || q === "en") return q;
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved === "am" || saved === "en") return saved;
    } catch {}
    return (navigator.language || "").toLowerCase().startsWith("am") ? "am" : "en";
  }

  const t = (key) => (T[key] ? T[key][lang === "am" ? 1 : 0] : key);
  const errText = (code) => (T["err_" + code] ? t("err_" + code) : t("err_server_error"));
  const fmtDate = (iso) => {
    try {
      return new Date(iso).toLocaleDateString(lang === "am" ? "am-ET" : "en-GB", { year: "numeric", month: "short", day: "numeric" });
    } catch {
      return "";
    }
  };
  const cdn = (url, tr) => (url && url.includes("/upload/") ? url.replace("/upload/", `/upload/${tr}/`) : url);

  /* Fetches JSON and throws on non-2xx so callers never treat an error object as data */
  async function getJson(url) {
    const res = await fetch(url);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "server_error");
    return data;
  }

  function el(tag, attrs = {}, kids = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else n.setAttribute(k, v === true ? "" : String(v));
    }
    (Array.isArray(kids) ? kids : [kids]).forEach((c) => { if (c != null) n.append(c); });
    return n;
  }

  function setStatus(node, type, text) {
    node.className = "status" + (type ? " " + type : "");
    node.textContent = text || "";
  }

  /* ---------- Language ---------- */
  function applyLang() {
    document.documentElement.lang = lang;
    document.title = t("doc_title");
    document.body.classList.toggle("lang-am", lang === "am");
    document.querySelectorAll("[data-i18n]").forEach((n) => { n.textContent = t(n.dataset.i18n); });
    $("#langToggle").textContent = lang === "am" ? "English" : "አማርኛ";
    renderAll();
  }

  function renderAll() {
    renderFilters();
    renderGallery();
    renderWishes();
  }

  /* ---------- Countdown ---------- */
  function tick() {
    const s = Math.max(0, Math.floor((TARGET - Date.now()) / 1000));
    const pad = (n) => String(n).padStart(2, "0");
    $("#cdDays").textContent = pad(Math.floor(s / 86400));
    $("#cdHours").textContent = pad(Math.floor((s % 86400) / 3600));
    $("#cdMinutes").textContent = pad(Math.floor((s % 3600) / 60));
    $("#cdSeconds").textContent = pad(s % 60);
  }

  /* ---------- Turnstile (optional) ---------- */
  async function initTurnstile() {
    try {
      const cfg = await getJson("/api/config");
      siteKey = cfg.turnstileSiteKey || null;
    } catch {
      siteKey = null;
    }
    if (!siteKey) {
      document.querySelectorAll(".ts-slot").forEach((n) => { n.hidden = true; });
      return;
    }
    window.eyTurnstileReady = () => {
      ["wish", "rsvp"].forEach((k) => {
        const slot = $(`#${k}Turnstile`);
        if (slot && window.turnstile) ts[k] = window.turnstile.render(slot, { sitekey: siteKey });
      });
    };
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=eyTurnstileReady&render=explicit";
    s.async = true;
    s.defer = true;
    document.head.append(s);
  }
  const tsToken = (k) => (siteKey && ts[k] !== undefined && window.turnstile ? window.turnstile.getResponse(ts[k]) : "") || "";
  const tsReset = (k) => { if (siteKey && ts[k] !== undefined && window.turnstile) window.turnstile.reset(ts[k]); };

  /* ---------- Signature pad (pointer events: finger, stylus, mouse) ---------- */
  const canvas = $("#sigCanvas");
  const ctx = canvas.getContext("2d");
  let drawing = false;
  let hasInk = false;
  let lastPt = null;

  function sizeCanvas() {
    if (hasInk) return;
    const r = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(r.width * ratio));
    canvas.height = Math.max(1, Math.round(r.height * ratio));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#D4AF37";
    ctx.fillStyle = "#D4AF37";
  }

  function clearSig() {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    hasInk = false;
  }

  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    drawing = true;
    lastPt = pos(e);
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 1.3, 0, Math.PI * 2);
    ctx.fill();
    hasInk = true;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = pos(e);
    ctx.beginPath();
    ctx.moveTo(lastPt.x, lastPt.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    lastPt = p;
  });
  const endStroke = () => { drawing = false; };
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
  window.addEventListener("resize", sizeCanvas);

  const canvasBlob = () => new Promise((resolve) => canvas.toBlob(resolve, "image/png"));

  /* ---------- Guestbook ---------- */
  async function loadWishes() {
    try {
      const data = await getJson("/api/wishes");
      wishes = Array.isArray(data) ? data : [];
    } catch {
      wishes = [];
    }
    renderWishes();
  }

  function renderWishes() {
    const list = $("#wishList");
    list.replaceChildren();
    if (!wishes.length) {
      list.append(el("p", { class: "muted center", text: t("gb_empty") }));
      return;
    }
    wishes.forEach((w) => {
      list.append(el("article", { class: "wish" }, [
        el("div", { class: "wish-head" }, [
          el("strong", { text: w.name }),
          el("span", { class: "badge", text: w.language === "am" ? "አማርኛ" : "English" }),
        ]),
        el("time", { class: "muted", text: fmtDate(w.created_at) }),
        w.message ? el("p", { class: "wish-msg", text: w.message }) : null,
        w.signature_url ? el("img", { class: "wish-sig", src: w.signature_url, alt: "Signature", loading: "lazy" }) : null,
      ]));
    });
  }

  $("#wishForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const st = $("#wishStatus");
    const btn = $("#wishSubmit");
    const name = $("#wishName").value.trim();
    const message = $("#wishMessage").value.trim();
    if (name.length < 2) return setStatus(st, "err", errText("name_required"));
    if (!message && !hasInk) return setStatus(st, "err", errText("wish_or_signature_required"));

    btn.disabled = true;
    setStatus(st, "", t("sending"));
    try {
      const fd = new FormData();
      fd.append("name", name);
      fd.append("language", $("#wishLang").value);
      fd.append("message", message);
      fd.append("website", $("#wishWebsite").value);
      fd.append("cf-turnstile-response", tsToken("wish"));
      if (hasInk) {
        const blob = await canvasBlob();
        if (!blob) throw new Error("signature_invalid");
        fd.append("signature", blob, "signature.png");
      }

      const res = await fetch("/api/wishes", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "server_error");

      $("#wishForm").reset();
      clearSig();
      tsReset("wish");
      setStatus(st, "ok", t("gb_pending_ok"));
    } catch (err) {
      tsReset("wish");
      setStatus(st, "err", errText(err.message));
    } finally {
      btn.disabled = false;
    }
  });

  $("#sigClear").addEventListener("click", clearSig);

  /* ---------- RSVP ---------- */
  $("#rsvpForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const st = $("#rsvpStatus");
    const btn = $("#rsvpSubmit");
    const choice = $("#rsvpAttend").value;
    const name = $("#rsvpName").value.trim();
    if (name.length < 2) return setStatus(st, "err", errText("name_required"));
    if (!choice) return setStatus(st, "err", errText("attend_required"));

    const body = {
      name,
      email: $("#rsvpEmail").value.trim(),
      phone: $("#rsvpPhone").value.trim(),
      attending: choice === "yes",
      guests: parseInt($("#rsvpGuests").value, 10) || 1,
      message: $("#rsvpMsg").value.trim(),
      website: $("#rsvpWebsite").value,
      "cf-turnstile-response": tsToken("rsvp"),
    };

    btn.disabled = true;
    setStatus(st, "", t("sending"));
    try {
      const res = await fetch("/api/rsvp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "server_error");

      $("#rsvpForm").reset();
      tsReset("rsvp");
      setStatus(st, "ok", t("rsvp_ok"));
    } catch (err) {
      tsReset("rsvp");
      setStatus(st, "err", errText(err.message));
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------- Gallery ---------- */
  async function loadMedia() {
    try {
      const [m, c] = await Promise.all([getJson("/api/media"), getJson("/api/categories")]);
      media = Array.isArray(m) ? m : [];
      categories = Array.isArray(c) ? c : [];
    } catch {
      media = [];
      categories = [];
    }
    renderHero();
    renderAll();
  }

  function renderHero() {
    const f = media.find((m) => m.is_featured && m.type === "image");
    if (!f) return;
    const bg = $("#heroBg");
    bg.style.backgroundImage = `url("${cdn(f.url, "f_auto,q_auto,w_1600,c_limit")}")`;
    bg.classList.add("on");
  }

  const capOf = (m) =>
    lang === "am"
      ? m.caption_am || m.caption_en || m.caption || ""
      : m.caption_en || m.caption || m.caption_am || "";

  const catName = (slug) => {
    const c = categories.find((x) => x.slug === slug);
    return c ? (lang === "am" ? c.name_am : c.name_en) : "";
  };

  function renderFilters() {
    const bar = $("#filters");
    bar.replaceChildren();
    const make = (slug, label) => {
      const b = el("button", { type: "button", class: "chip" + (activeCat === slug ? " active" : ""), text: label });
      b.addEventListener("click", () => { activeCat = slug; renderAll(); });
      return b;
    };
    bar.append(make("all", t("filter_all")));
    categories.forEach((c) => bar.append(make(c.slug, lang === "am" ? c.name_am : c.name_en)));
  }

  function renderGallery() {
    const g = $("#gallery-grid");
    g.replaceChildren();
    const items = media.filter((m) => activeCat === "all" || m.category === activeCat);
    imgItems = items.filter((m) => m.type === "image");
    if (!items.length) {
      g.append(el("p", { class: "muted center", text: t("gallery_empty") }));
      return;
    }
    items.forEach((m) => {
      const cap = capOf(m);
      let mediaNode;
      if (m.type === "video") {
        mediaNode = el("video", { src: m.url, controls: true, preload: "metadata", playsinline: true });
      } else {
        mediaNode = el("img", { src: cdn(m.url, "f_auto,q_auto,w_700,c_limit"), alt: cap, loading: "lazy" });
        mediaNode.addEventListener("click", () => openLightbox(imgItems.indexOf(m)));
      }
      g.append(el("figure", { class: "item" }, [
        mediaNode,
        el("figcaption", { class: "cap" }, [
          el("span", { text: cap }),
          el("small", { text: catName(m.category) }),
        ]),
      ]));
    });
  }

  function showLightbox() {
    const m = imgItems[lbIndex];
    const body = $("#lbBody");
    body.replaceChildren();
    if (!m) return;
    body.append(el("img", { src: cdn(m.url, "f_auto,q_auto,w_1600,c_limit"), alt: capOf(m) }));
    $("#lbCap").textContent = capOf(m);
  }

  function openLightbox(i) {
    if (i < 0) return;
    lbIndex = i;
    showLightbox();
    $("#lightbox").hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeLightbox() {
    $("#lightbox").hidden = true;
    document.body.style.overflow = "";
    $("#lbBody").replaceChildren();
  }

  function stepLightbox(d) {
    if (!imgItems.length) return;
    lbIndex = (lbIndex + d + imgItems.length) % imgItems.length;
    showLightbox();
  }

  $("#lbClose").addEventListener("click", closeLightbox);
  $("#lbPrev").addEventListener("click", () => stepLightbox(-1));
  $("#lbNext").addEventListener("click", () => stepLightbox(1));
  document.addEventListener("keydown", (e) => {
    if ($("#lightbox").hidden) return;
    if (e.key === "Escape") closeLightbox();
    if (e.key === "ArrowLeft") stepLightbox(-1);
    if (e.key === "ArrowRight") stepLightbox(1);
  });
  let touchX = null;
  const lb = $("#lightbox");
  lb.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  lb.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) stepLightbox(dx < 0 ? 1 : -1);
    touchX = null;
  }, { passive: true });

  /* ---------- QR print ---------- */
  $("#printBtn").addEventListener("click", () => window.print());

  /* ---------- Language toggle ---------- */
  $("#langToggle").addEventListener("click", () => {
    lang = lang === "am" ? "en" : "am";
    try { localStorage.setItem(LANG_KEY, lang); } catch {}
    applyLang();
  });

  /* ---------- Boot ---------- */
  applyLang();
  tick();
  setInterval(tick, 1000);
  sizeCanvas();
  loadMedia();
  loadWishes();
  initTurnstile();
})();