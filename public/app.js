/* ============================================================
   EDOM & YOHI — Wedding Invitation
   app.js
   Bilingual • Countdown • Gallery • Guest Wishes • RSVP
   Digital Signature • QR Code • Mobile Navigation
   ============================================================ */

"use strict";

/* ---------------- CONFIGURATION ---------------- */

const CONFIG = {
  weddingDate: "2027-01-01T10:00:00",
  api: {
    media: "/api/media",
    categories: "/api/categories",
    wishes: "/api/wishes",
    rsvp: "/api/rsvp",
    qr: "/api/qr.svg"
  },
  refreshInterval: 60000
};

const $ = (selector, parent = document) =>
  parent.querySelector(selector);

const $$ = (selector, parent = document) =>
  [...parent.querySelectorAll(selector)];

let currentLanguage =
  localStorage.getItem("wedding-language") || "en";

let galleryItems = [];
let galleryCategories = [];
let activeCategory = "all";
let signatureDrawing = false;
let signatureHasContent = false;

/* ---------------- TRANSLATIONS ---------------- */

const translations = {
  en: {
    loading: "Loading...",
    home: "Home",
    story: "Our Story",
    details: "Details",
    gallery: "Gallery",
    wishes: "Wishes",
    rsvp: "RSVP",
    sendWish: "SEND YOUR WISHES ↗",
    sending: "SENDING...",
    submitRsvp: "SUBMIT RSVP ↗",
    submitting: "SUBMITTING...",
    wishSuccess: "Your message has been submitted for approval.",
    rsvpSuccess: "Thank you. Your RSVP has been received.",
    required: "Please complete the required fields.",
    networkError: "Connection error. Please try again.",
    noPhotos: "No photos available yet.",
    galleryError: "Gallery is temporarily unavailable.",
    wishesError: "Guest wishes are temporarily unavailable.",
    noWishes: "Be the first to leave a wish.",
    clearSignature: "Clear Signature",
    all: "All",
    days: "Days",
    hours: "Hours",
    minutes: "Minutes",
    seconds: "Seconds"
  },

  am: {
    loading: "በመጫን ላይ...",
    home: "መነሻ",
    story: "የእኛ ታሪክ",
    details: "ዝርዝር",
    gallery: "ምስሎች",
    wishes: "መልዕክቶች",
    rsvp: "ምላሽ",
    sendWish: "መልዕክትዎን ይላኩ ↗",
    sending: "በመላክ ላይ...",
    submitRsvp: "ምላሽዎን ይላኩ ↗",
    submitting: "በመላክ ላይ...",
    wishSuccess: "መልዕክትዎ ለማጣራት ተልኳል።",
    rsvpSuccess: "እናመሰግናለን። ምላሽዎ ደርሶናል።",
    required: "እባክዎ አስፈላጊውን መረጃ ይሙሉ።",
    networkError: "የኢንተርኔት ችግር አጋጥሟል። እንደገና ይሞክሩ።",
    noPhotos: "እስካሁን ፎቶዎች አልተጨመሩም።",
    galleryError: "የፎቶ ማዕከሉ ለጊዜው አይገኝም።",
    wishesError: "የእንግዶች መልዕክቶች ለጊዜው አይገኙም።",
    noWishes: "የመጀመሪያው መልዕክት ይተዉ።",
    clearSignature: "ፊርማውን አጥፋ",
    all: "ሁሉም",
    days: "ቀናት",
    hours: "ሰዓታት",
    minutes: "ደቂቃዎች",
    seconds: "ሰከንዶች"
  }
};

function t(key) {
  return translations[currentLanguage]?.[key] ||
    translations.en[key] ||
    key;
}

/* ---------------- LANGUAGE SWITCHER ---------------- */

function applyLanguage(language) {
  currentLanguage = language === "am" ? "am" : "en";

  document.documentElement.lang = currentLanguage;

  document.body.classList.toggle(
    "am",
    currentLanguage === "am"
  );

  $$("[data-en][data-am]").forEach(element => {
    element.textContent = element.dataset[currentLanguage];
  });

  localStorage.setItem("wedding-language", currentLanguage);

  const toggle = $("#langToggle");

  if (toggle) {
    toggle.textContent =
      currentLanguage === "en" ? "EN | አማ" : "አማ | EN";
  }

  updateCountdown();
  renderGallery(activeCategory);
}

function initializeLanguage() {
  applyLanguage(currentLanguage);

  const toggle = $("#langToggle");

  if (toggle) {
    toggle.addEventListener("click", () => {
      applyLanguage(currentLanguage === "en" ? "am" : "en");
    });
  }
}

/* ---------------- MOBILE NAVIGATION ---------------- */

function initializeNavigation() {
  const menuButton = $("#menu-toggle");
  const navigation = $("#main-nav");

  if (!menuButton || !navigation) return;

  menuButton.addEventListener("click", () => {
    const isOpen = navigation.classList.toggle("open");

    menuButton.setAttribute(
      "aria-expanded",
      String(isOpen)
    );

    menuButton.textContent = isOpen ? "×" : "☰";
  });

  $$("a", navigation).forEach(link => {
    link.addEventListener("click", () => {
      navigation.classList.remove("open");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.textContent = "☰";
    });
  });

  document.addEventListener("click", event => {
    if (
      !navigation.contains(event.target) &&
      !menuButton.contains(event.target)
    ) {
      navigation.classList.remove("open");
      menuButton.setAttribute("aria-expanded", "false");
      menuButton.textContent = "☰";
    }
  });
}

/* ---------------- COUNTDOWN ---------------- */

function updateCountdown() {
  const countdown = $("#countdown");
  if (!countdown) return;

  const dateString =
    countdown.dataset.weddingDate || CONFIG.weddingDate;

  const targetDate = new Date(dateString).getTime();

  if (!Number.isFinite(targetDate)) return;

  const difference = targetDate - Date.now();

  const values = difference > 0
    ? {
        days: Math.floor(difference / 86400000),
        hours: Math.floor((difference / 3600000) % 24),
        minutes: Math.floor((difference / 60000) % 60),
        seconds: Math.floor((difference / 1000) % 60)
      }
    : {
        days: 0,
        hours: 0,
        minutes: 0,
        seconds: 0
      };

  Object.entries(values).forEach(([key, value]) => {
    const element = $(`#count-${key}`);

    if (element) {
      element.textContent = String(value).padStart(2, "0");
    }
  });
}

/* ---------------- DATE AND WEDDING DETAILS ---------------- */

function initializeWeddingDetails() {
  const countdown = $("#countdown");

  if (!countdown) return;

  const date = new Date(
    countdown.dataset.weddingDate || CONFIG.weddingDate
  );

  if (Number.isNaN(date.getTime())) return;

  const dateText = date.toLocaleDateString(
    currentLanguage === "am" ? "am-ET" : "en-US",
    {
      year: "numeric",
      month: "long",
      day: "numeric"
    }
  );

  const detailDate = $("#detail-date");

  if (detailDate && detailDate.textContent.includes("announced")) {
    detailDate.textContent = dateText;
  }

  const heroDate = $("#wedding-date");

  if (heroDate && heroDate.textContent === "OUR SPECIAL DAY") {
    heroDate.textContent = dateText.toUpperCase();
  }
}

/* ---------------- API HELPER ---------------- */

async function apiRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...(options.headers || {})
    }
  });

  let result = {};

  try {
    result = await response.json();
  } catch {
    throw new Error("Invalid server response.");
  }

  if (!response.ok) {
    throw new Error(
      result.error ||
      result.message ||
      `Request failed (${response.status})`
    );
  }

  return result;
}

/* ---------------- STATUS MESSAGES ---------------- */

function showStatus(element, message, success = true) {
  if (!element) return;

  element.textContent = message;

  element.style.color = success
    ? "#d4af37"
    : "#ff7777";

  element.setAttribute("role", "status");
}

function setButtonLoading(button, loading, normalText) {
  if (!button) return;

  button.disabled = loading;
  button.textContent = loading
    ? t("sending")
    : normalText;

  button.style.opacity = loading ? ".65" : "1";
}

/* ---------------- DIGITAL SIGNATURE ---------------- */

function initializeSignature() {
  const canvas = $("#signature-canvas");
  if (!canvas) return;

  const context = canvas.getContext("2d");

  if (!context) return;

  context.strokeStyle = "#171717";
  context.lineWidth = 4;
  context.lineCap = "round";
  context.lineJoin = "round";

  function getPosition(event) {
    const rect = canvas.getBoundingClientRect();

    return {
      x: (event.clientX - rect.left) *
        canvas.width / rect.width,

      y: (event.clientY - rect.top) *
        canvas.height / rect.height
    };
  }

  canvas.addEventListener("pointerdown", event => {
    event.preventDefault();

    signatureDrawing = true;
    signatureHasContent = true;

    canvas.setPointerCapture(event.pointerId);

    const position = getPosition(event);

    context.beginPath();
    context.moveTo(position.x, position.y);
  });

  canvas.addEventListener("pointermove", event => {
    if (!signatureDrawing) return;

    event.preventDefault();

    const position = getPosition(event);

    context.lineTo(position.x, position.y);
    context.stroke();
  });

  function stopDrawing() {
    signatureDrawing = false;
    context.closePath();
  }

  canvas.addEventListener("pointerup", stopDrawing);
  canvas.addEventListener("pointercancel", stopDrawing);

  const clearButton = $("#clear-signature");

  if (clearButton) {
    clearButton.addEventListener("click", clearSignature);
  }

  function clearSignature() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    signatureHasContent = false;
  }

  window.clearWeddingSignature = clearSignature;
}

function getSignatureData() {
  const canvas = $("#signature-canvas");

  if (!canvas || !signatureHasContent) return "";

  return canvas.toDataURL("image/png");
}

/* ---------------- GUEST WISHES ---------------- */

async function loadWishes() {
  const container = $("#wishes-list");

  if (!container) return;

  try {
    const result = await apiRequest(CONFIG.api.wishes);

    const wishes = Array.isArray(result)
      ? result
      : result.wishes || [];

    container.replaceChildren();

    if (!wishes.length) {
      container.textContent = t("noWishes");
      return;
    }

    wishes.forEach(wish => {
      const card = document.createElement("article");
      card.className = "wish-card";

      const name = document.createElement("h3");
      name.textContent = wish.name || "Guest";

      const message = document.createElement("p");
      message.textContent = wish.message || "";

      card.append(name, message);

      if (wish.signature_url) {
        const image = document.createElement("img");

        image.src = wish.signature_url;
        image.alt = "Guest signature";
        image.loading = "lazy";

        card.append(image);
      }

      container.append(card);
    });

  } catch (error) {
    console.error("Wishes loading error:", error);
    container.textContent = t("wishesError");
  }
}

function initializeWishForm() {
  const form = $("#wish-form");

  if (!form) return;

  form.addEventListener("submit", async event => {
    event.preventDefault();

    const status = $("#wish-message-status");
    const submit = form.querySelector('[type="submit"]');

    const data = {
      name: form.elements.name.value.trim(),
      language: form.elements.language.value,
      message: form.elements.message.value.trim(),
      signature: getSignatureData()
    };

    if (!data.name || !data.message) {
      showStatus(status, t("required"), false);
      return;
    }

    setButtonLoading(submit, true);

    try {
      await apiRequest(CONFIG.api.wishes, {
        method: "POST",
        body: JSON.stringify(data)
      });

      showStatus(status, t("wishSuccess"));

      form.reset();

      if (window.clearWeddingSignature) {
        window.clearWeddingSignature();
      }

      signatureHasContent = false;

      await loadWishes();

    } catch (error) {
      console.error("Wish submission error:", error);

      showStatus(
        status,
        error.message || t("networkError"),
        false
      );

    } finally {
      setButtonLoading(
        submit,
        false,
        t("sendWish")
      );
    }
  });
}

/* ---------------- RSVP ---------------- */

function initializeRsvpForm() {
  const form = $("#rsvp-form");

  if (!form) return;

  form.addEventListener("submit", async event => {
    event.preventDefault();

    const status = $("#rsvp-status");
    const submit = form.querySelector('[type="submit"]');

    const data = {
      name: form.elements.name.value.trim(),
      email: form.elements.email.value.trim(),
      phone: form.elements.phone.value.trim(),
      guests: Number(form.elements.guests.value),
      attending: form.elements.attending.value,
      message: form.elements.message.value.trim()
    };

    if (
      !data.name ||
      !data.attending ||
      !Number.isInteger(data.guests) ||
      data.guests < 1 ||
      data.guests > 20
    ) {
      showStatus(status, t("required"), false);
      return;
    }

    setButtonLoading(submit, true);

    try {
      await apiRequest(CONFIG.api.rsvp, {
        method: "POST",
        body: JSON.stringify(data)
      });

      showStatus(status, t("rsvpSuccess"));

      form.reset();

    } catch (error) {
      console.error("RSVP submission error:", error);

      showStatus(
        status,
        error.message || t("networkError"),
        false
      );

    } finally {
      setButtonLoading(
        submit,
        false,
        t("submitRsvp")
      );
    }
  });
}

/* ---------------- GALLERY ---------------- */

function getSafeImageUrl(value) {
  if (!value || typeof value !== "string") return "";

  try {
    const url = new URL(value, window.location.origin);

    if (!["http:", "https:"].includes(url.protocol)) {
      return "";
    }

    return url.href;

  } catch {
    return "";
  }
}

async function loadCategories() {
  try {
    const result = await apiRequest(CONFIG.api.categories);

    galleryCategories = Array.isArray(result)
      ? result
      : result.categories || [];

    renderCategoryButtons();

  } catch (error) {
    console.error("Categories loading error:", error);
  }
}

function renderCategoryButtons() {
  const container = $("#filters");

  if (!container) return;

  container.replaceChildren();

  const allButton = document.createElement("button");

  allButton.type = "button";
  allButton.className = "filter-btn active";
  allButton.dataset.category = "all";
  allButton.textContent = t("all");

  container.append(allButton);

  galleryCategories.forEach(category => {
    const button = document.createElement("button");

    button.type = "button";
    button.className = "filter-btn";

    button.dataset.category =
      category.slug || category.name;

    button.textContent =
      currentLanguage === "am"
        ? category.name_am || category.name
        : category.name_en || category.name;

    container.append(button);
  });
}

async function loadGallery() {
  const grid = $("#gallery-grid");

  if (!grid) return;

  try {
    const result = await apiRequest(CONFIG.api.media);

    galleryItems = Array.isArray(result)
      ? result
      : result.media || [];

    renderGallery(activeCategory);

  } catch (error) {
    console.error("Gallery loading error:", error);
    grid.textContent = t("galleryError");
  }
}

function renderGallery(category = "all") {
  const grid = $("#gallery-grid");

  if (!grid) return;

  activeCategory = category;
  grid.replaceChildren();

  const filtered = galleryItems.filter(item => {
    const isImage =
      !item.type ||
      item.type === "image" ||
      item.type === "photo";

    const matches =
      category === "all" ||
      item.category === category ||
      item.category_slug === category;

    return isImage && matches;
  });

  if (!filtered.length) {
    const empty = document.createElement("p");

    empty.className = "gallery-loading";
    empty.textContent = t("noPhotos");

    grid.append(empty);
    return;
  }

  filtered.forEach(item => {
    const url = getSafeImageUrl(item.url);

    if (!url) return;

    const button = document.createElement("button");

    button.type = "button";
    button.className = "gallery-item";
    button.setAttribute(
      "aria-label",
      item.caption || "Open wedding photo"
    );

    const image = document.createElement("img");

    image.src = url;
    image.alt = item.caption || "Edom and Yohi";
    image.loading = "lazy";

    button.append(image);

    button.addEventListener("click", () => {
      openLightbox(url, item.caption);
    });

    grid.append(button);
  });

  $$(".filter-btn").forEach(button => {
    button.classList.toggle(
      "active",
      button.dataset.category === category
    );
  });
}

function initializeGalleryFilters() {
  const filters = $("#filters");

  if (!filters) return;

  filters.addEventListener("click", event => {
    const button = event.target.closest("[data-category]");

    if (!button) return;

    renderGallery(button.dataset.category);
  });
}

/* ---------------- LIGHTBOX ---------------- */

function openLightbox(url, caption = "") {
  const lightbox = $("#lightbox");
  const image = $("#lightbox-image");

  if (!lightbox || !image) return;

  image.src = url;
  image.alt = caption || "Wedding gallery photo";

  lightbox.classList.add("open");
  document.body.style.overflow = "hidden";
}

function closeLightbox() {
  const lightbox = $("#lightbox");
  const image = $("#lightbox-image");

  if (!lightbox) return;

  lightbox.classList.remove("open");

  if (image) image.src = "";

  document.body.style.overflow = "";
}

function initializeLightbox() {
  const closeButton = $("#lightbox-close");
  const lightbox = $("#lightbox");

  if (closeButton) {
    closeButton.addEventListener("click", closeLightbox);
  }

  if (lightbox) {
    lightbox.addEventListener("click", event => {
      if (event.target === lightbox) {
        closeLightbox();
      }
    });
  }

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      closeLightbox();
    }
  });
}

/* ---------------- QR CODE ---------------- */

function initializeQrCode() {
  const qr = $("#wedding-qr");

  if (!qr) return;

  qr.src = `${CONFIG.api.qr}?v=${Date.now()}`;

  qr.addEventListener("error", () => {
    qr.alt = "QR code is temporarily unavailable";
  });
}

/* ---------------- PRINT ---------------- */

function initializePrint() {
  const button = $("#print-invitation");

  if (!button) return;

  button.addEventListener("click", () => {
    window.print();
  });
}

/* ---------------- FOOTER ---------------- */

function initializeFooter() {
  const year = $("#current-year");

  if (year) {
    year.textContent = new Date().getFullYear();
  }
}

/* ---------------- INITIALIZATION ---------------- */

async function initializeWeddingWebsite() {
  initializeLanguage();
  initializeNavigation();
  initializeWeddingDetails();
  initializeSignature();
  initializeWishForm();
  initializeRsvpForm();
  initializeGalleryFilters();
  initializeLightbox();
  initializePrint();
  initializeFooter();
  initializeQrCode();

  updateCountdown();

  setInterval(
    updateCountdown,
    1000
  );

  await Promise.all([
    loadCategories(),
    loadGallery(),
    loadWishes()
  ]);
}

if (document.readyState === "loading") {
  document.addEventListener(
    "DOMContentLoaded",
    initializeWeddingWebsite
  );
} else {
  initializeWeddingWebsite();
}