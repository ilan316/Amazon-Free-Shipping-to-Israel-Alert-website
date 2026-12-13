/* ===========================
   REVEAL ON SCROLL
   =========================== */

const revealNodes = document.querySelectorAll(".reveal");

if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.15 }
  );

  revealNodes.forEach((node) => observer.observe(node));
} else {
  revealNodes.forEach((node) => node.classList.add("in"));
}

/* ===========================
   ANIMATED COUNTERS
   =========================== */

const counters = document.querySelectorAll(".counter");

if ("IntersectionObserver" in window && counters.length > 0) {
  const counterObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;

        const el = entry.target;
        const target = parseInt(el.dataset.target, 10);
        const duration = 1400;
        const start = performance.now();

        const tick = (now) => {
          const elapsed = now - start;
          const progress = Math.min(elapsed / duration, 1);
          // Ease-out cubic
          const eased = 1 - Math.pow(1 - progress, 3);
          el.textContent = Math.round(eased * target).toLocaleString("he-IL");
          if (progress < 1) requestAnimationFrame(tick);
        };

        requestAnimationFrame(tick);
        counterObserver.unobserve(el);
      });
    },
    { threshold: 0.6 }
  );

  counters.forEach((counter) => counterObserver.observe(counter));
}

/* ===========================
   HAMBURGER MENU
   =========================== */

const hamburgerBtn = document.getElementById("hamburger-btn");
const mainNav = document.getElementById("main-nav");

if (hamburgerBtn && mainNav) {
  hamburgerBtn.addEventListener("click", () => {
    const isOpen = mainNav.classList.toggle("open");
    hamburgerBtn.setAttribute("aria-expanded", isOpen);
  });
  // סגור תפריט בלחיצה על לינק
  mainNav.querySelectorAll("a").forEach(link => {
    link.addEventListener("click", () => {
      mainNav.classList.remove("open");
      hamburgerBtn.setAttribute("aria-expanded", "false");
    });
  });
  // סגור בלחיצה מחוץ לנאב
  document.addEventListener("click", (e) => {
    if (!hamburgerBtn.contains(e.target) && !mainNav.contains(e.target)) {
      mainNav.classList.remove("open");
      hamburgerBtn.setAttribute("aria-expanded", "false");
    }
  });
}

/* ===========================
   STICKY NAV SHADOW
   =========================== */

const topbar = document.getElementById("topbar");

const onScroll = () => {
  if (!topbar) return;
  topbar.classList.toggle("scrolled", window.scrollY > 20);

  // Floating CTA logic
  const floatingCta = document.getElementById("floating-cta");
  const downloadSection = document.getElementById("download");

  if (floatingCta && downloadSection) {
    const scrolled = window.scrollY > 450;
    const downloadRect = downloadSection.getBoundingClientRect();
    const nearDownload = downloadRect.top < window.innerHeight && downloadRect.bottom > 0;
    const nearBottom = (window.innerHeight + window.scrollY) >= document.documentElement.scrollHeight - 120;

    if (scrolled && !nearDownload && !nearBottom) {
      floatingCta.classList.add("visible");
    } else {
      floatingCta.classList.remove("visible");
    }
  }
};

window.addEventListener("scroll", onScroll, { passive: true });

/* ===========================
   CTA CLICK TRACKING
   =========================== */

["hero-web-btn", "nav-web-btn"].forEach(
  (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("click", () => {
      if (window.va) {
        window.va("event", { name: "cta_click", source: id });
      }
    });
  }
);

/* ===========================
   CONTACT FORM
   =========================== */

const contactForm = document.querySelector("#contact-form");

if (contactForm) {
  const nameInput = document.querySelector("#contact-name");
  const emailInput = document.querySelector("#contact-email");
  const messageInput = document.querySelector("#contact-message");
  const privacyInput = document.querySelector("#contact-privacy");
  const statusEl = document.querySelector("#contact-status");
  const submitBtn = contactForm.querySelector("button[type='submit']");

  const setRequiredValidity = (input, message) => {
    if (!input) return true;
    if (!input.value.trim()) {
      input.setCustomValidity(message);
      return false;
    }
    input.setCustomValidity("");
    return true;
  };

  [nameInput, emailInput, messageInput].forEach((input) => {
    if (!input) return;
    input.addEventListener("input", () => input.setCustomValidity(""));
  });
  if (privacyInput) {
    privacyInput.addEventListener("change", () => privacyInput.setCustomValidity(""));
  }

  contactForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const isNameValid = setRequiredValidity(nameInput, "יש למלא שם");
    const isEmailValid = setRequiredValidity(emailInput, "יש למלא אימייל");
    const isMessageValid = setRequiredValidity(messageInput, "יש למלא תוכן פנייה");
    if (privacyInput && !privacyInput.checked) {
      privacyInput.setCustomValidity("יש לאשר את מדיניות הפרטיות");
    } else if (privacyInput) {
      privacyInput.setCustomValidity("");
    }

    if (!isNameValid || !isEmailValid || !isMessageValid || !contactForm.checkValidity()) {
      contactForm.reportValidity();
      if (statusEl) statusEl.textContent = "יש למלא את כל שדות החובה לפני שליחה.";
      return;
    }

    const payload = {
      name: nameInput.value.trim(),
      email: emailInput.value.trim(),
      message: messageInput.value.trim(),
      _subject: "[פנייה מהאתר] AMZ Free Ship Alert",
      _captcha: "false",
      _template: "table",
    };

    try {
      if (submitBtn) submitBtn.disabled = true;
      if (statusEl) statusEl.textContent = "שולח פנייה...";

      const res = await fetch("https://app.amzfreeil.com/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: payload.name, email: payload.email, message: payload.message }),
      });

      if (!res.ok) throw new Error("Submit failed");

      if (statusEl) statusEl.textContent = "הפנייה נשלחה בהצלחה.";
      contactForm.reset();
    } catch (err) {
      if (statusEl) {
        statusEl.innerHTML =
          'שליחה נכשלה. אפשר לשלוח ידנית לכתובת: <strong>alerts@amzfreeil.com</strong>';
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

/* ===========================
   PRODUCT VIEW TRACKING (prices.html)
   =========================== */

const priceCards = document.querySelectorAll(".price-card");

if ("IntersectionObserver" in window && priceCards.length > 0) {
  const seenAsins = JSON.parse(sessionStorage.getItem("viewedProductAsins") || "[]");

  const productViewObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;

        const card = entry.target;
        productViewObserver.unobserve(card);

        const body = card.querySelector(".price-card-body[data-asin]");
        const amazonLink = card.querySelector(".btn-amazon");
        const asinMatch = amazonLink && amazonLink.href.match(/\/dp\/([A-Z0-9]{10})/);
        const asin = (body && body.dataset.asin) || (asinMatch && asinMatch[1]);
        if (!asin) return;

        if (seenAsins.includes(asin)) return;
        seenAsins.push(asin);
        sessionStorage.setItem("viewedProductAsins", JSON.stringify(seenAsins));

        const titleEl = card.querySelector(".price-card-title");
        const name = titleEl ? titleEl.textContent.trim() : asin;

        if (window.va) {
          window.va("event", { name: "product_view", asin, product: name });
        }

        const payload = JSON.stringify({ asin, name });
        if (navigator.sendBeacon) {
          navigator.sendBeacon("/api/product-view", new Blob([payload], { type: "application/json" }));
        } else {
          fetch("/api/product-view", { method: "POST", headers: { "Content-Type": "application/json" }, body: payload, keepalive: true });
        }
      });
    },
    { threshold: 0.5 }
  );

  priceCards.forEach((card) => productViewObserver.observe(card));
}

/* ===========================
   PRICES HUB: TABS + SEARCH + CATEGORY CHIPS (prices.html)
   Without JS both panels render in sequence; this only enhances.
   =========================== */

(function initPricesHub() {
  const tools = document.querySelector("[data-hub-tools]");
  if (!tools) return;
  const panels = Array.from(document.querySelectorAll(".hub-panel[data-tab]"));
  const tabs = Array.from(tools.querySelectorAll(".hub-tab[data-tab]"));
  const chips = Array.from(document.querySelectorAll(".hub-nav a[data-cat]"));
  const search = document.getElementById("hub-search");
  const countEl = tools.querySelector(".hub-count");
  if (!panels.length || !tabs.length) return;

  document.documentElement.classList.add("js-hub");
  tools.hidden = false;

  const state = { tab: "il", cat: "", q: "" };
  const norm = (t) => (t || "").toLowerCase().replace(/\s+/g, " ").trim();
  panels.forEach((p) =>
    p.querySelectorAll(".price-card").forEach((c) => {
      const t = c.querySelector(".price-card-title");
      c.dataset.search = norm(t ? t.textContent : "");
    })
  );

  function render() {
    let shown = 0;
    const perCat = {};
    panels.forEach((panel) => {
      const active = panel.dataset.tab === state.tab;
      panel.hidden = !active;
      if (!active) return;
      panel.querySelectorAll(".hub-section").forEach((sec) => {
        let n = 0;
        const catOk = !state.cat || sec.dataset.cat === state.cat;
        sec.querySelectorAll(".price-card").forEach((card) => {
          const qOk = !state.q || card.dataset.search.includes(state.q);
          if (qOk) perCat[sec.dataset.cat] = (perCat[sec.dataset.cat] || 0) + 1;
          const vis = catOk && qOk;
          card.hidden = !vis;
          if (vis) n++;
        });
        sec.hidden = n === 0;
        shown += n;
      });
      const empty = panel.querySelector(".hub-empty");
      if (empty) empty.hidden = shown > 0;
    });
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === state.tab)));
    chips.forEach((a) => {
      const n = perCat[a.dataset.cat] || 0;
      const span = a.querySelector("span");
      if (span) span.textContent = n;
      a.hidden = n === 0 && a.dataset.cat !== state.cat;
      a.classList.toggle("is-active", a.dataset.cat === state.cat);
      a.setAttribute("aria-pressed", String(a.dataset.cat === state.cat));
    });
    if (countEl) countEl.textContent = shown === 1 ? "מוצג דגם אחד" : "מוצגים " + shown + " דגמים";
  }

  tabs.forEach((t) =>
    t.addEventListener("click", () => {
      state.tab = t.dataset.tab;
      state.cat = "";
      render();
    })
  );
  chips.forEach((a) =>
    a.addEventListener("click", (e) => {
      e.preventDefault();
      state.cat = state.cat === a.dataset.cat ? "" : a.dataset.cat;
      render();
    })
  );
  if (search) {
    search.addEventListener("input", () => {
      state.q = norm(search.value);
      render();
    });
  }

  function fromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return false;
    const target = document.getElementById(id);
    const panel = target && target.closest(".hub-panel[data-tab]");
    if (!panel) return false;
    state.tab = panel.dataset.tab;
    state.cat = target.dataset.cat || "";
    render();
    target.scrollIntoView();
    return true;
  }
  window.addEventListener("hashchange", fromHash);
  if (!fromHash()) render();
})();

/* ===========================
   SHARE BUTTON + UTM TRACKING (blog posts)
   =========================== */

function buildShareUrl(base, { utm_source, utm_campaign, utm_content }) {
  const u = new URL(base, window.location.origin);
  u.searchParams.set('utm_source', utm_source);
  u.searchParams.set('utm_medium', 'share');
  u.searchParams.set('utm_campaign', utm_campaign);
  u.searchParams.set('utm_content', utm_content);
  return u.toString();
}

function trackShare({ type, id, name, channel }) {
  if (window.va) {
    window.va('event', { name: 'product_share', id, type, channel });
  }
  const payload = JSON.stringify({ type, id, name, channel });
  if (navigator.sendBeacon) {
    navigator.sendBeacon('/api/product-share', new Blob([payload], { type: 'application/json' }));
  } else {
    fetch('/api/product-share', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true });
  }
}

function shareUrlsForChannels(base, campaign, contentId) {
  return {
    whatsapp: buildShareUrl(base, { utm_source: 'whatsapp', utm_campaign: campaign, utm_content: contentId }),
    telegram: buildShareUrl(base, { utm_source: 'telegram', utm_campaign: campaign, utm_content: contentId }),
    copy: buildShareUrl(base, { utm_source: 'copy', utm_campaign: campaign, utm_content: contentId }),
    native: buildShareUrl(base, { utm_source: 'native', utm_campaign: campaign, utm_content: contentId }),
  };
}

function closeSharePopover() {
  const existing = document.querySelector('.share-popover');
  if (existing) existing.remove();
}

function openSharePopover(anchorBtn, title, urls, trackPayload) {
  closeSharePopover();
  const pop = document.createElement('div');
  pop.className = 'share-popover';
  pop.innerHTML = `
    <a href="https://wa.me/?text=${encodeURIComponent(title + ' ' + urls.whatsapp)}" target="_blank" rel="noopener" class="share-option" data-channel="whatsapp">💬 וואטסאפ</a>
    <a href="https://t.me/share/url?url=${encodeURIComponent(urls.telegram)}&text=${encodeURIComponent(title)}" target="_blank" rel="noopener" class="share-option" data-channel="telegram">✈️ טלגרם</a>
    <button type="button" class="share-option" data-channel="copy">🔗 העתק קישור</button>
  `;
  document.body.appendChild(pop);
  const rect = anchorBtn.getBoundingClientRect();
  pop.style.position = 'absolute';
  pop.style.top = `${window.scrollY + rect.bottom + 6}px`;
  pop.style.left = `${window.scrollX + rect.left}px`;

  pop.querySelectorAll('[data-channel]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      const channel = el.getAttribute('data-channel');
      if (channel === 'copy') {
        e.preventDefault();
        try {
          await navigator.clipboard.writeText(urls.copy);
          el.textContent = '✅ הועתק';
          setTimeout(closeSharePopover, 800);
        } catch (err) {
          // clipboard unavailable, leave popover open
        }
      } else {
        closeSharePopover();
      }
      trackShare({ ...trackPayload, channel });
    });
  });

  setTimeout(() => {
    document.addEventListener('click', function onDocClick(e) {
      if (!pop.contains(e.target) && e.target !== anchorBtn) {
        closeSharePopover();
        document.removeEventListener('click', onDocClick);
      }
    });
  }, 0);
}

async function handleShareClick(anchorBtn, { type, id, name, base, campaign }) {
  const urls = shareUrlsForChannels(base, campaign, id);
  const trackPayload = { type, id, name };

  if (navigator.share) {
    try {
      await navigator.share({ title: name, text: name, url: urls.native });
      trackShare({ ...trackPayload, channel: 'native' });
    } catch (err) {
      // user cancelled the OS share sheet — no tracking fired
    }
    return;
  }
  openSharePopover(anchorBtn, name, urls, trackPayload);
}

const blogShareBtn = document.querySelector('.btn-share[data-slug]');
if (blogShareBtn) {
  blogShareBtn.addEventListener('click', () => {
    handleShareClick(blogShareBtn, {
      type: 'blog',
      id: blogShareBtn.getAttribute('data-slug'),
      name: blogShareBtn.getAttribute('data-title') || document.title,
      base: window.location.pathname,
      campaign: 'blog_share',
    });
  });
}

// Alert modal
const alertModal = document.getElementById('alert-modal');
const alertClose = document.getElementById('alert-modal-close');
if (alertModal && alertClose) {
  alertClose.addEventListener('click', () => {
    alertModal.classList.add('hidden');
  });
}
