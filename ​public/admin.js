/* ============================================================================
   EDOM & YOHI — Admin dashboard
   Wires the admin.html page to the server.js API endpoints.
   ============================================================================ */

const $  = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "html") node.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const c of children) {
    if (c == null) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

function msg(target, text, type = "") {
  const node = typeof target === "string" ? $(target) : target;
  if (!node) return;
  node.textContent = text;
  node.className = "msg " + type;
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: Object.assign({ "Content-Type": "application/json" }, opts.headers || {}),
    method: opts.method,
    body: opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[c]));

/* ============================================================================
   AUTH
   ============================================================================ */
async function checkSession() {
  try {
    await api("/api/admin/me");
    showDash();
  } catch {
    $("#dashView").hidden = true;
    $("#loginView").hidden = false;
  }
}

function showDash() {
  $("#loginView").hidden = true;
  $("#dashView").hidden = false;
  loadOverview();
  loadCategories();
  setTab("overview");
}

$("#loginBtn").addEventListener("click", async () => {
  msg("#loginMsg", "");
  const password = $("#pwd").value;
  if (!password) return msg("#loginMsg", "Please enter your password.", "err");
  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    $("#pwd").value = "";
    showDash();
  } catch (e) {
    msg("#loginMsg", e.message, "err");
  }
});

$("#pwd").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("#loginBtn").click();
});

$("#logoutBtn").addEventListener("click", async () => {
  try { await api("/api/admin/logout", { method: "POST" }); } catch {}
  $("#dashView").hidden = true;
  $("#loginView").hidden = false;
});

/* ============================================================================
   TABS
   ============================================================================ */
const PANELS = ["overview", "wishes", "rsvps", "media", "guests"];

function setTab(name) {
  $$(".tabs button").forEach((btn) => {
    const active = btn.dataset.tab === name;
    btn.classList.toggle("ghost", !active);
  });
  $$("[data-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== name;
  });
  if (name === "wishes") loadWishes();
  if (name === "rsvps") loadRsvps();
  if (name === "media") { loadCategories(); loadMedia(); }
  if (name === "guests") loadGuests();
  if (name === "overview") loadOverview();
}

$$(".tabs button").forEach((btn) => {
  btn.addEventListener("click", () => setTab(btn.dataset.tab));
});

/* ============================================================================
   OVERVIEW
   ============================================================================ */
async function loadOverview() {
  try {
    const s = await api("/api/admin/stats");
    const grid = $("#statGrid");
    grid.innerHTML = "";
    const stats = [
      { label: "RSVPs", value: s.rsvps_total },
      { label: "Confirmed guests", value: s.confirmed_guests },
      { label: "Declined", value: s.declined },
      { label: "Wishes", value: s.wishes_total },
      { label: "Pending wishes", value: s.wishes_pending },
      { label: "Signatures", value: s.signatures_total },
      { label: "Photos", value: s.photos },
      { label: "Videos", value: s.videos },
    ];
    for (const stat of stats) {
      grid.appendChild(
        el("div", { class: "stat" },
          el("b", {}, String(stat.value)),
          el("span", {}, stat.label),
        )
      );
    }
  } catch (e) {
    $("#statGrid").innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
  }
}

/* ============================================================================
   WISHES
   ============================================================================ */
async function loadWishes() {
  const status = $("#wStatus").value;
  const kind = $("#wKind").value;
  const q = new URLSearchParams();
  if (status) q.set("status", status);
  if (kind) q.set("kind", kind);

  const csv = $("#wCsv");
  csv.href = "/api/admin/wishes.csv" + (q.toString() ? "?" + q.toString() : "");

  try {
    const list = await api("/api/admin/wishes" + (q.toString() ? "?" + q.toString() : ""));
    const root = $("#wishAdmin");
    root.innerHTML = "";
    if (!list.length) {
      root.innerHTML = '<p class="muted">No entries match the current filter.</p>';
      return;
    }
    for (const w of list) {
      const head = el("div", { class: "entry-head" },
        el("strong", {}, w.name),
        el("span", { class: "tag " + w.status }, w.status),
        el("span", { class: "tag" }, w.language === "am" ? "አማርኛ" : "English"),
        el("span", { class: "muted" }, new Date(w.created_at).toLocaleString()),
      );

      const body = el("div", {});
      if (w.message) body.appendChild(el("p", {}, w.message));
      if (w.signature_url) {
        const img = el("img", {
          class: "sig-thumb",
          src: w.signature_url,
          alt: "Signature",
          loading: "lazy",
        });
        body.appendChild(img);
      }

      const actions = el("div", { class: "row", style: "margin-top:10px" });
      for (const status of ["approved", "rejected", "hidden"]) {
        if (w.status === status) continue;
        actions.appendChild(el("button", {
          class: "small ghost",
          onclick: async () => {
            try {
              await api("/api/admin/wishes/" + w.id, {
                method: "PATCH",
                body: JSON.stringify({ status }),
              });
              loadWishes();
              loadOverview();
            } catch (e) { alert(e.message); }
          },
        }, "Mark " + status));
      }
      actions.appendChild(el("button", {
        class: "small danger",
        onclick: async () => {
          if (!confirm("Delete this entry permanently?")) return;
          try {
            await api("/api/admin/wishes/" + w.id, { method: "DELETE" });
            loadWishes();
            loadOverview();
          } catch (e) { alert(e.message); }
        },
      }, "Delete"));

      root.appendChild(el("div", { class: "entry" }, head, body, actions));
    }
  } catch (e) {
    $("#wishAdmin").innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
  }
}

$("#wStatus").addEventListener("change", loadWishes);
$("#wKind").addEventListener("change", loadWishes);

/* ============================================================================
   RSVPs
   ============================================================================ */
async function loadRsvps() {
  const q = $("#rSearch").value.trim();
  const url = "/api/admin/rsvps" + (q ? "?q=" + encodeURIComponent(q) : "");
  try {
    const list = await api(url);
    $("#rCount").textContent = list.length + " response" + (list.length === 1 ? "" : "s");
    const wrap = $("#rsvpAdmin");
    wrap.innerHTML = "";
    if (!list.length) {
      wrap.innerHTML = '<p class="muted">No RSVPs yet.</p>';
      return;
    }
    const table = el("table", {},
      el("thead", {},
        el("tr", {},
          el("th", {}, "Name"),
          el("th", {}, "Email"),
          el("th", {}, "Phone"),
          el("th", {}, "Attending"),
          el("th", {}, "Guests"),
          el("th", {}, "Message"),
          el("th", {}, "Date"),
          el("th", {}, ""),
        ),
      ),
    );
    const tbody = el("tbody", {});
    for (const r of list) {
      const tr = el("tr", {},
        el("td", {}, r.name),
        el("td", {}, r.email || "—"),
        el("td", {}, r.phone || "—"),
        el("td", {}, r.attending ? "Yes" : "No"),
        el("td", {}, String(r.guests)),
        el("td", {}, r.message || "—"),
        el("td", {}, new Date(r.created_at).toLocaleDateString()),
        el("td", {},
          el("button", {
            class: "small danger",
            onclick: async () => {
              if (!confirm("Delete this response?")) return;
              try {
                await api("/api/admin/rsvps/" + r.id, { method: "DELETE" });
                loadRsvps();
                loadOverview();
              } catch (e) { alert(e.message); }
            },
          }, "Delete"),
        ),
      );
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
  } catch (e) {
    $("#rsvpAdmin").innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
  }
}

$("#rSearchBtn").addEventListener("click", loadRsvps);
$("#rSearch").addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadRsvps();
});

/* ============================================================================
   MEDIA
   ============================================================================ */
async function loadCategories() {
  try {
    const list = await api("/api/categories");
    const sel = $("#uCategory");
    const current = sel.value;
    sel.innerHTML = "";
    for (const c of list) {
      sel.appendChild(el("option", { value: c.slug }, `${c.name_en} / ${c.name_am}`));
    }
    if (current) sel.value = current;
  } catch (e) {
    console.warn("Categories unavailable", e);
  }
}

async function loadMedia() {
  try {
    const list = await api("/api/media");
    const root = $("#mediaAdmin");
    root.innerHTML = "";
    if (!list.length) {
      root.innerHTML = '<p class="muted">No media uploaded yet.</p>';
      return;
    }
    const categories = await api("/api/categories").catch(() => []);
    for (const m of list) {
      const container = el("div", { class: "media-item" });
      if (m.type === "video") {
        container.appendChild(el("video", {
          src: m.url,
          controls: true,
          preload: "metadata",
        }));
      } else {
        container.appendChild(el("img", {
          src: m.url,
          alt: m.caption_en || "Wedding media",
          loading: "lazy",
        }));
      }

      const body = el("div", { class: "body" });
      const catSelect = el("select", {});
      for (const c of categories) {
        catSelect.appendChild(
          el("option", { value: c.slug, selected: c.slug === m.category ? "" : null },
            c.name_en)
        );
      }
      catSelect.addEventListener("change", async () => {
        try {
          await api("/api/admin/media/" + m.id, {
            method: "PATCH",
            body: JSON.stringify({ category: catSelect.value }),
          });
        } catch (e) { alert(e.message); }
      });
      body.appendChild(catSelect);

      const capEn = el("input", {
        type: "text",
        placeholder: "Caption (EN)",
        value: m.caption_en || "",
        maxlength: "200",
      });
      const capAm = el("input", {
        type: "text",
        placeholder: "Caption (AM)",
        value: m.caption_am || "",
        maxlength: "200",
      });
      body.appendChild(capEn);
      body.appendChild(capAm);

      const saveCaption = el("button", {
        class: "small ghost",
        onclick: async () => {
          try {
            await api("/api/admin/media/" + m.id, {
              method: "PATCH",
              body: JSON.stringify({
                caption_en: capEn.value.trim(),
                caption_am: capAm.value.trim(),
              }),
            });
            alert("Saved");
          } catch (e) { alert(e.message); }
        },
      }, "Save captions");
      body.appendChild(saveCaption);

      const acts = el("div", { class: "acts", style: "margin-top:8px" });
      if (!m.is_featured) {
        acts.appendChild(el("button", {
          class: "small ghost",
          onclick: async () => {
            try {
              await api("/api/admin/media/" + m.id + "/feature", { method: "PATCH" });
              loadMedia();
            } catch (e) { alert(e.message); }
          },
        }, "Set as featured"));
      } else {
        acts.appendChild(el("span", { class: "tag approved" }, "Featured"));
      }
      acts.appendChild(el("button", {
        class: "small danger",
        onclick: async () => {
          if (!confirm("Delete this media permanently?")) return;
          try {
            await api("/api/admin/media/" + m.id, { method: "DELETE" });
            loadMedia();
            loadOverview();
          } catch (e) { alert(e.message); }
        },
      }, "Delete"));
      body.appendChild(acts);

      container.appendChild(body);
      root.appendChild(container);
    }
  } catch (e) {
    $("#mediaAdmin").innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
  }
}

$("#uploadBtn").addEventListener("click", async () => {
  const input = $("#uFiles");
  const files = Array.from(input.files || []);
  if (!files.length) return msg("#uMsg", "Choose at least one file.", "err");

  $("#uploadBtn").disabled = true;
  msg("#uMsg", "Uploading…");

  const category = $("#uCategory").value || "general";
  const captionEn = $("#uCapEn").value.trim();
  const captionAm = $("#uCapAm").value.trim();

  let uploaded = 0;
  let failed = 0;

  for (const file of files) {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("category", category);
    fd.append("caption_en", captionEn);
    fd.append("caption_am", captionAm);

    try {
      const res = await fetch("/api/admin/media", {
        method: "POST",
        body: fd,
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      uploaded++;
    } catch (e) {
      failed++;
      console.error("Upload failed:", file.name, e.message);
    }
  }

  input.value = "";
  $("#uCapEn").value = "";
  $("#uCapAm").value = "";
  $("#uploadBtn").disabled = false;

  if (failed === 0) {
    msg("#uMsg", `Uploaded ${uploaded} file${uploaded === 1 ? "" : "s"}.`, "ok");
  } else {
    msg("#uMsg", `Uploaded ${uploaded}, failed ${failed}.`, "err");
  }
  loadMedia();
  loadOverview();
});

$("#catBtn").addEventListener("click", async () => {
  msg("#cMsg", "");
  const payload = {
    slug: $("#cSlug").value.trim().toLowerCase(),
    name_en: $("#cEn").value.trim(),
    name_am: $("#cAm").value.trim(),
  };
  if (!payload.slug || !payload.name_en) {
    return msg("#cMsg", "Slug and English name are required.", "err");
  }
  try {
    await api("/api/admin/categories", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    msg("#cMsg", "Category added.", "ok");
    $("#cSlug").value = "";
    $("#cEn").value = "";
    $("#cAm").value = "";
    loadCategories();
  } catch (e) {
    msg("#cMsg", e.message, "err");
  }
});

/* ============================================================================
   GUESTS
   ============================================================================ */
async function loadGuests() {
  try {
    const list = await api("/api/admin/guests");
    const wrap = $("#guestList");
    wrap.innerHTML = "";
    if (!list.length) {
      wrap.innerHTML = '<p class="muted">No guests added yet.</p>';
      return;
    }
    const table = el("table", {},
      el("thead", {},
        el("tr", {},
          el("th", {}, "Name"),
          el("th", {}, "Email"),
          el("th", {}, "Phone"),
          el("th", {}, "Notes"),
          el("th", {}, ""),
        ),
      ),
    );
    const tbody = el("tbody", {});
    for (const g of list) {
      const tr = el("tr", {},
        el("td", {}, g.name),
        el("td", {}, g.email || "—"),
        el("td", {}, g.phone || "—"),
        el("td", {}, g.notes || "—"),
        el("td", {},
          el("button", {
            class: "small danger",
            onclick: async () => {
              if (!confirm("Delete this guest?")) return;
              try {
                await api("/api/admin/guests/" + g.id, { method: "DELETE" });
                loadGuests();
              } catch (e) { alert(e.message); }
            },
          }, "Delete"),
        ),
      );
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
  } catch (e) {
    $("#guestList").innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
  }
}

$("#addGuestBtn").addEventListener("click", async () => {
  msg("#guestMsg", "");
  const payload = {
    name: $("#gName").value.trim(),
    email: $("#gEmail").value.trim(),
    phone: $("#gPhone").value.trim(),
    notes: $("#gNotes").value.trim(),
  };
  if (payload.name.length < 2) {
    return msg("#guestMsg", "Please enter a name.", "err");
  }
  try {
    await api("/api/admin/guests", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    msg("#guestMsg", "Guest added.", "ok");
    $("#gName").value = "";
    $("#gEmail").value = "";
    $("#gPhone").value = "";
    $("#gNotes").value = "";
    loadGuests();
  } catch (e) {
    msg("#guestMsg", e.message, "err");
  }
});

/* ============================================================================
   INIT
   ============================================================================ */
checkSession(); 