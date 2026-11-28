/* EDOM & YOHI — admin dashboard (English) */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  function el(tag, attrs = {}, kids = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else if (k === "on") Object.entries(v).forEach(([ev, fn]) => n.addEventListener(ev, fn));
      else n.setAttribute(k, v === true ? "" : String(v));
    }
    (Array.isArray(kids) ? kids : [kids]).forEach((c) => { if (c != null) n.append(c); });
    return n;
  }
  const btn = (text, cls, onClick) => el("button", { type: "button", class: cls, text, on: { click: onClick } });
  const note = (node, text, ok) => { node.textContent = text; node.className = "msg " + (ok ? "ok" : "err"); };
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : "");

  async function api(path, opts = {}) {
    const headers = {};
    let body = opts.body;
    if (opts.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.json);
    }
    const res = await fetch(path, { method: opts.method || "GET", body, headers, credentials: "same-origin" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error || `HTTP ${res.status}`);
      e.status = res.status;
      throw e;
    }
    return data;
  }

  /* ---------- Session ---------- */
  async function checkSession() {
    try {
      await api("/api/admin/me");
      showDash();
    } catch {
      showLogin();
    }
  }
  function showLogin() {
    $("#dashView").hidden = true;
    $("#loginView").hidden = false;
  }
  function showDash() {
    $("#loginView").hidden = true;
    $("#dashView").hidden = false;
    selectTab("overview");
  }

  $("#loginBtn").addEventListener("click", async () => {
    try {
      await api("/api/admin/login", { method: "POST", json: { password: $("#pwd").value } });
      $("#pwd").value = "";
      showDash();
    } catch (e) {
      note($("#loginMsg"), e.message === "rate_limited" ? "Too many attempts. Wait 15 minutes." : e.message, false);
    }
  });
  $("#pwd").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#loginBtn").click(); });
  $("#logoutBtn").addEventListener("click", async () => {
    await api("/api/admin/logout", { method: "POST" }).catch(() => {});
    showLogin();
  });

  /* ---------- Tabs ---------- */
  const loaders = {
    overview: () => loadStats(),
    wishes: () => loadWishes(),
    rsvps: () => loadRsvps(),
    media: () => { loadCategories().then(loadMediaAdmin); },
    guests: () => loadGuests(),
  };
  function selectTab(name) {
    $$("[data-tab]").forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle("ghost", !on);
    });
    $$("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== name; });
    loaders[name]().catch((e) => console.warn(e));
  }
  $$("[data-tab]").forEach((b) => b.addEventListener("click", () => selectTab(b.dataset.tab)));

  /* ---------- Overview ---------- */
  async function loadStats() {
    const s = await api("/api/admin/stats");
    const cards = [
      ["RSVPs", s.rsvps_total],
      ["Confirmed guests", s.confirmed_guests],
      ["Declined", s.declined],
      ["Wishes", s.wishes_total],
      ["Pending", s.wishes_pending],
      ["Signatures", s.signatures_total],
      ["Photos", s.photos],
      ["Videos", s.videos],
      ["Visitors", "Not tracked"],
    ];
    $("#statGrid").replaceChildren(...cards.map(([label, v]) =>
      el("div", { class: "stat" }, [el("b", { text: String(v) }), el("span", { text: label })])));
  }

  /* ---------- Wishes & signatures ---------- */
  async function loadWishes() {
    const qs = new URLSearchParams();
    if ($("#wStatus").value) qs.set("status", $("#wStatus").value);
    if ($("#wKind").value) qs.set("kind", $("#wKind").value);
    $("#wCsv").href = "/api/admin/wishes.csv?" + qs.toString();
    const rows = await api("/api/admin/wishes?" + qs.toString());
    const box = $("#wishAdmin");
    box.replaceChildren();
    if (!rows.length) { box.append(el("p", { class: "muted", text: "No entries." })); return; }

    const labels = { approved: "Approve", rejected: "Reject", hidden: "Hide", pending: "Set pending" };
    rows.forEach((w) => {
      const actions = Object.keys(labels)
        .filter((s) => s !== w.status)
        .map((s) => btn(labels[s], s === "approved" ? "small" : "small ghost", () => setWishStatus(w.id, s)));
      actions.push(btn("Delete", "small danger", () => removeWish(w.id)));

      box.append(el("div", { class: "entry" }, [
        el("div", { class: "entry-head" }, [
          el("strong", { text: w.name }),
          el("span", { class: "tag " + w.status, text: w.status }),
          el("span", { class: "muted", text: (w.language || "").toUpperCase() }),
          el("span", { class: "muted", text: fmt(w.created_at) }),
        ]),
        w.message ? el("p", { text: w.message }) : null,
        w.signature_url
          ? el("a", { href: w.signature_url, target: "_blank", rel: "noopener" }, [
              el("img", { class: "sig-thumb", src: w.signature_url, alt: "Signature" }),
            ])
          : null,
        el("div", { class: "row" }, actions),
      ]));
    });
  }

  async function setWishStatus(id, status) {
    try {
      await api(`/api/admin/wishes/${id}`, { method: "PATCH", json: { status } });
      loadWishes();
      loadStats();
    } catch (e) { alert(e.message); }
  }

  async function removeWish(id) {
    if (!confirm("Delete this entry and its signature permanently?")) return;
    try {
      await api(`/api/admin/wishes/${id}`, { method: "DELETE" });
      loadWishes();
      loadStats();
    } catch (e) { alert(e.message); }
  }

  /* ---------- RSVPs ---------- */
  async function loadRsvps() {
    const q = $("#rSearch").value.trim();
    const rows = await api("/api/admin/rsvps" + (q ? "?q=" + encodeURIComponent(q) : ""));
    $("#rCount").textContent = `${rows.length} record(s)${q ? " matching search" : ""}`;
    const box = $("#rsvpAdmin");
    box.replaceChildren();
    if (!rows.length) { box.append(el("p", { class: "muted", text: "No RSVPs." })); return; }
    const head = el("tr", {}, ["Name", "Email", "Phone", "Attending", "Guests", "Message", "Date", ""].map((h) => el("th", { text: h })));
    const body = rows.map((r) => el("tr", {}, [
      el("td", { text: r.name }),
      el("td", { text: r.email || "—" }),
      el("td", { text: r.phone || "—" }),
      el("td", { text: r.attending ? "Yes" : "No" }),
      el("td", { text: String(r.guests) }),
      el("td", { text: r.message || "—" }),
      el("td", { text: fmt(r.created_at) }),
      el("td", {}, [btn("Delete", "small danger", () => removeRsvp(r.id))]),
    ]));
    box.append(el("table", {}, [el("thead", {}, [head]), el("tbody", {}, body)]));
  }
  async function removeRsvp(id) {
    if (!confirm("Delete this RSVP?")) return;
    try { await api(`/api/admin/rsvps/${id}`, { method: "DELETE" }); loadRsvps(); loadStats(); }
    catch (e) { alert(e.message); }
  }
  $("#rSearchBtn").addEventListener("click", () => loadRsvps());
  $("#rSearch").addEventListener("keydown", (e) => { if (e.key === "Enter") loadRsvps(); });

  /* ---------- Media ---------- */
  async function loadCategories() {
    const cats = await fetch("/api/categories").then((r) => r.json());
    const sel = $("#uCategory");
    const current = sel.value;
    sel.replaceChildren(...cats.map((c) => el("option", { value: c.slug, text: `${c.name_en} / ${c.name_am}` })));
    if (current) sel.value = current;
    return cats;
  }

  async function loadMediaAdmin() {
    const [items, cats] = await Promise.all([
      fetch("/api/media").then((r) => r.json()),
      fetch("/api/categories").then((r) => r.json()),
    ]);
    const grid = $("#mediaAdmin");
    grid.replaceChildren();
    items.forEach((m) => {
      const preview = m.type === "video"
        ? el("video", { src: m.url, controls: true, preload: "metadata" })
        : el("img", { src: m.url, alt: m.caption_en || "" });
      const catSel = el("select", {}, cats.map((c) => el("option", { value: c.slug, text: c.name_en })));
      catSel.value = m.category;
      const enIn = el("input", { value: m.caption_en || "", placeholder: "Caption (English)", maxlength: 200 });
      const amIn = el("input", { value: m.caption_am || "", placeholder: "Caption (Amharic)", maxlength: 200 });
      const orderIn = el("input", { type: "number", value: m.sort_order, placeholder: "Order" });

      grid.append(el("div", { class: "media-item" }, [
        preview,
        el("div", { class: "body" }, [
          enIn, amIn, catSel, orderIn,
          el("div", { class: "acts" }, [
            btn("Save", "small", async () => {
              try {
                await api(`/api/admin/media/${m.id}`, {
                  method: "PATCH",
                  json: { caption_en: enIn.value, caption_am: amIn.value, category: catSel.value, sort_order: Number(orderIn.value) || 0 },
                });
                loadMediaAdmin();
              } catch (e) { alert(e.message); }
            }),
            btn(m.is_featured ? "★ Featured" : "Feature", "small ghost", async () => {
              try { await api(`/api/admin/media/${m.id}/feature`, { method: "PATCH" }); loadMediaAdmin(); }
              catch (e) { alert(e.message); }
            }),
            btn("Delete", "small danger", async () => {
              if (!confirm("Delete this file permanently from Cloudinary and the gallery?")) return;
              try { await api(`/api/admin/media/${m.id}`, { method: "DELETE" }); loadMediaAdmin(); loadStats(); }
              catch (e) { alert(e.message); }
            }),
          ]),
        ]),
      ]));
    });
    if (!items.length) grid.append(el("p", { class: "muted", text: "No media uploaded yet." }));
  }

  $("#uploadBtn").addEventListener("click", async () => {
    const files = [...$("#uFiles").files];
    const msg = $("#uMsg");
    if (!files.length) return note(msg, "Choose at least one file.", false);
    const up = $("#uploadBtn");
    up.disabled = true;
    let ok = 0;
    const failed = [];
    for (let i = 0; i < files.length; i++) {
      note(msg, `Uploading ${i + 1} of ${files.length}: ${files[i].name}`, true);
      const fd = new FormData();
      fd.append("file", files[i]);
      fd.append("category", $("#uCategory").value);
      fd.append("caption_en", $("#uCapEn").value.trim());
      fd.append("caption_am", $("#uCapAm").value.trim());
      try { await api("/api/admin/media", { method: "POST", body: fd }); ok++; }
      catch (e) { failed.push(`${files[i].name} (${e.message})`); }
    }
    up.disabled = false;
    $("#uFiles").value = "";
    note(msg, failed.length ? `Uploaded ${ok}. Failed: ${failed.join(", ")}` : `Uploaded ${ok} file(s).`, !failed.length);
    loadMediaAdmin();
    loadStats();
  });

  $("#catBtn").addEventListener("click", async () => {
    try {
      await api("/api/admin/categories", {
        method: "POST",
        json: { slug: $("#cSlug").value.trim(), name_en: $("#cEn").value.trim(), name_am: $("#cAm").value.trim() },
      });
      note($("#cMsg"), "Category added.", true);
      $("#cSlug").value = ""; $("#cEn").value = ""; $("#cAm").value = "";
      loadCategories();
      loadMediaAdmin();
    } catch (e) { note($("#cMsg"), e.message, false); }
  });

  /* ---------- Guest list (existing feature) ---------- */
  async function loadGuests() {
    const rows = await api("/api/admin/guests");
    const box = $("#guestList");
    box.replaceChildren();
    if (!rows.length) { box.append(el("p", { class: "muted", text: "No guests added yet." })); return; }
    const head = el("tr", {}, ["Name", "Email", "Phone", "Notes", ""].map((h) => el("th", { text: h })));
    const body = rows.map((g) => el("tr", {}, [
      el("td", { text: g.name }),
      el("td", { text: g.email || "—" }),
      el("td", { text: g.phone || "—" }),
      el("td", { text: g.notes || "—" }),
      el("td", {}, [btn("Delete", "small danger", async () => {
        if (!confirm("Delete this guest?")) return;
        try { await api(`/api/admin/guests/${g.id}`, { method: "DELETE" }); loadGuests(); }
        catch (e) { alert(e.message); }
      })]),
    ]));
    box.append(el("table", {}, [el("thead", {}, [head]), el("tbody", {}, body)]));
  }

  $("#addGuestBtn").addEventListener("click", async () => {
    try {
      await api("/api/admin/guests", {
        method: "POST",
        json: {
          name: $("#gName").value.trim(),
          email: $("#gEmail").value.trim(),
          phone: $("#gPhone").value.trim(),
          notes: $("#gNotes").value.trim(),
        },
      });
      ["#gName", "#gEmail", "#gPhone", "#gNotes"].forEach((s) => { $(s).value = ""; });
      note($("#guestMsg"), "Guest added.", true);
      loadGuests();
    } catch (e) { note($("#guestMsg"), e.message, false); }
  });

  checkSession();
})();