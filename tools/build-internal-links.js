#!/usr/bin/env node
/**
 * build-internal-links.js — בונה את רשת הקישורים הפנימיים של האתר.
 *
 * אידמפוטנטי: ריצה שנייה ברצף חייבת להשאיר `git diff` ריק. זו בדיקת הקבלה.
 *
 * מה הוא עושה:
 *   1. סורק blog/*.html, מסווג כל קובץ כסקירת מוצר או כמדריך עריכתי
 *      (deny-list סגור ב-tools/category-map.json), ומשייך דלי קטגוריה.
 *   2. מזריק בלוק "מוצרים דומים" בין <!-- RELATED:START --> ל-<!-- RELATED:END -->
 *      בכל סקירה — 4 סקירות מאותו דלי, round-robin, כך שכל סקירה מקבלת
 *      בדיוק 4 קישורים נכנסים חדשים.
 *   3. משכתב את ה-breadcrumb של הסקירות ל: דף הבית › סקירות מוצרים › {קטגוריה} › {מוצר}
 *      (גם בטקסט וגם ב-BreadcrumbList JSON-LD).
 *   4. מתקן קישור שבור: ../mekhs-umaam-amazon-israel.html → mekhs-umaam-amazon-israel.html
 *   5. בונה מחדש את prices.html בין <!-- HUB:START --> ל-<!-- HUB:END --> —
 *      תפריט עוגנים + סקשן לכל דלי. הכרטיסים מועברים verbatim, המחירים נשמרים.
 *   6. מזריק בלוק "סקירות מוצרים שכדאי לראות" בין <!-- PICKS:START --> ל-
 *      <!-- PICKS:END --> בכל מדריך עריכתי — 6 סקירות, בעדיפות לאלה שגוגל
 *      טרם אינדקס (tools/index-status.json). זו הקשת ההפוכה: סמכות זורמת
 *      מהמדריכים המדורגים אל הסקירות התקועות. גוף הטקסט של המדריך לא נוגע.
 *   7. כותב blog/categories.json (ארטיפקט אודיט).
 *
 * ללא תלויות. Node 18+.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BLOG_DIR = path.join(ROOT, 'blog');
const BLOG_INDEX = path.join(BLOG_DIR, 'index.html');
const PRICES = path.join(ROOT, 'prices.html');
const MAP_FILE = path.join(__dirname, 'category-map.json');
const AUDIT_FILE = path.join(BLOG_DIR, 'categories.json');
const INDEX_STATUS = path.join(__dirname, 'index-status.json');
// Written by tools/thumb_crops.py: og:image URL → "x,y,w,h" of the product
// inside Amazon's white canvas ("" = no crop). Missing file = no cropping.
const THUMB_CROPS = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'thumb-crops.json'), 'utf8')); }
  catch { return {}; }
})();

// Amazon serves a crop when `CRx,y,w,h_` is appended to the modifier chain:
// "X._SL500_.jpg" → "X._SL500_CR21,146,458,207_.jpg" (coords measured on that
// same URL, so they line up). Cards then show the product edge-to-edge
// instead of a tiny shoe in a big white square.
function thumbSrc(url) {
  const crop = THUMB_CROPS[url];
  if (!crop) return url;
  const m = url.match(/^(.*\/images\/I\/[^/.]+)(?:\.(_[^/]*_))?\.(jpg|jpeg|png)$/i);
  if (!m) return url;
  return `${m[1]}.${m[2] || '_'}CR${crop}_.${m[3]}`;
}

const RELATED_COUNT = 4;
const PICKS_COUNT = 6;

// ---------------------------------------------------------------- utilities

/** מסיר variation selector כדי שהשוואת אימוג'י תהיה יציבה. */
const normEmoji = (s) => (s || '').replace(/️/g, '');

/** BOM-safe read/write — prices.html שומר BOM ואסור לאבד אותו. */
function readFile(p) {
  return fs.readFileSync(p, 'utf8');
}

/**
 * שומר על סגנון סופי-השורה של הקובץ המקורי. עותק העבודה כאן הוא CRLF
 * (core.autocrlf), וכתיבת LF הייתה מייצרת דיף ענק ומדומה.
 */
function writeIfChanged(p, next, changed) {
  const prev = fs.existsSync(p) ? readFile(p) : null;
  if (prev !== null && prev.includes('\r\n')) {
    next = next.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  }
  if (prev === next) return false;
  fs.writeFileSync(p, next, 'utf8');
  changed.push(path.relative(ROOT, p).replace(/\\/g, '/'));
  return true;
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** ההופכי של esc — הכרחי כדי לא לקודד פעמיים בין ריצות (&quot; → &amp;quot;). */
function unesc(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** ה-JSON-LD מכיל את השם כמחרוזת JSON — מרכאות כפולות חייבות בריחה. */
function jsonStr(s) {
  return JSON.stringify(String(s));
}

// ------------------------------------------------------------- category map

const cmap = JSON.parse(readFile(MAP_FILE));
const BUCKETS = cmap.buckets;
const BUCKET_BY_ID = new Map(BUCKETS.map((b) => [b.id, b]));
const EMOJI_MAP = new Map(
  Object.entries(cmap.emoji).map(([k, v]) => [normEmoji(k), v])
);
const LEAF_MAP = new Map(Object.entries(cmap.leaves));
const OVERRIDES = new Map(Object.entries(cmap.overrides));
const EDITORIAL = new Set(cmap.editorial);
// index.html הוא עמוד רשימה, לא מדריך — אין לו גוף מאמר לתלות בו בלוק.
const EDITORIAL_GUIDES = cmap.editorial.filter((s) => s !== 'index');
const GUIDES = cmap.guides.catalog;
const GUIDE_BY_SLUG = new Map(GUIDES.map((g) => [g.slug, g]));
const GUIDE_BY_BUCKET = cmap.guides.byBucket;
const KEYWORDS = (cmap.keywords || []).map((r) => ({
  bucket: r.bucket,
  match: r.match.map((s) => s.toLowerCase()),
}));

const warnings = [];
const keywordFallbacks = [];

// מוגדר אחרי warnings — loadNotIndexed דוחף לשם.
const NOT_INDEXED = loadNotIndexed();

/**
 * רשת ביטחון לאימוג'י לא ממופה. ה-eyebrow נכתב ע"י LLM בהנחיה פתוחה
 * (blog_utils.py), ולכן כל נישה חדשה עלולה ליפול ל-misc. מחפשים רמז בשם
 * המוצר (עברית) וב-slug (אנגלית) יחד. הכלל הראשון שמתאים מנצח — הסדר
 * ב-category-map.json הוא שמכריע בין חופפים (מצלמת ילדים ≠ בקבוק לילדים).
 */
function classifyByKeyword(post) {
  const hay = `${post.name} ${post.slug}`.toLowerCase();
  for (const rule of KEYWORDS) {
    const hit = rule.match.find((kw) => hay.includes(kw));
    if (hit) return { bucket: rule.bucket, hit };
  }
  return null;
}

function classify(post) {
  if (OVERRIDES.has(post.slug)) return OVERRIDES.get(post.slug);
  if (post.leaf && LEAF_MAP.has(post.leaf)) return LEAF_MAP.get(post.leaf);
  const e = normEmoji(post.emoji);
  if (e && EMOJI_MAP.has(e)) return EMOJI_MAP.get(e);

  const kw = classifyByKeyword(post);
  if (kw) {
    keywordFallbacks.push({
      slug: post.slug,
      emoji: post.emoji,
      keyword: kw.hit,
      bucket: kw.bucket,
    });
    return kw.bucket;
  }

  warnings.push(
    `אימוג'י לא ממופה "${post.emoji}" (leaf: "${post.leaf}") — ${post.slug} שויך ל-misc`
  );
  return 'misc';
}

// ----------------------------------------------------------------- scan blog

/** חילוץ שם המוצר מהפריט האחרון ב-breadcrumb (יציב בין הפורמט הישן לחדש). */
function extractCrumbName(html) {
  const nav = html.match(/<nav class="blog-breadcrumb"[\s\S]*?<\/nav>/);
  if (!nav) return null;
  const spans = [...nav[0].matchAll(/<span(?![^>]*aria-hidden)[^>]*>([\s\S]*?)<\/span>/g)];
  if (!spans.length) return null;
  return unesc(spans[spans.length - 1][1].replace(/<[^>]+>/g, '')).trim();
}

function scanPosts() {
  const posts = [];
  for (const file of fs.readdirSync(BLOG_DIR).filter((f) => f.endsWith('.html'))) {
    const slug = file.replace(/\.html$/, '');
    if (EDITORIAL.has(slug)) continue;

    const abs = path.join(BLOG_DIR, file);
    const html = readFile(abs);

    const crumbName = extractCrumbName(html);
    const post = {
      slug,
      file: abs,
      html,
      noindex: /<meta[^>]+name=["']robots["'][^>]+noindex/i.test(html),
      image: (html.match(/<meta property="og:image" content="([^"]+)"/) || [, ''])[1],
      emoji: (html.match(/<p class="eyebrow">\s*(\S+)/) || [, ''])[1],
      leaf: (html.match(/"category":\s*"([^"]*)"/) || [, ''])[1],
      // "AMD Ryzen 7 9800X3D — ביקורת" → "AMD Ryzen 7 9800X3D"
      name: (crumbName || '').replace(/\s*—\s*ביקורת\s*$/, '').trim(),
      crumbName: crumbName || '',
    };
    if (!post.name) {
      warnings.push(`אין breadcrumb תקין ב-${slug} — הקובץ דולג`);
      continue;
    }
    post.bucket = classify(post);
    posts.push(post);
  }
  posts.sort((a, b) => a.slug.localeCompare(b.slug));
  return posts;
}

// ------------------------------------------------------- related-block build

function relatedCard(target) {
  const b = BUCKET_BY_ID.get(target.bucket);
  return [
    `        <a class="blog-index-card" href="${target.slug}.html">`,
    `          <img class="blog-index-card__thumb" src="${esc(thumbSrc(target.image))}" alt="${esc(target.name)}" width="280" height="147" loading="lazy" style="object-fit:contain;background:#fff;padding:10px;" />`,
    `          <div class="blog-card-body" style="padding:20px;">`,
    `            <div class="blog-index-card__cat">${b.emoji} ${esc(b.label)}</div>`,
    `            <h3 class="blog-index-card__title">${esc(target.name)}</h3>`,
    `            <div class="blog-index-card__footer"><span class="blog-index-card__read">לסקירה ←</span></div>`,
    `          </div>`,
    `        </a>`,
  ].join('\n');
}

function relatedBlock(post, targets) {
  const b = BUCKET_BY_ID.get(post.bucket);
  return [
    `    <!-- RELATED:START -->`,
    `    <section class="section" style="max-width:860px;margin:0 auto 48px;">`,
    `      <h2 style="font-family:Rubik,sans-serif;font-size:1.25rem;margin-bottom:8px;">מוצרים דומים</h2>`,
    `      <p style="color:#4d5a70;font-size:.9rem;margin:0 0 24px;">עוד סקירות בקטגוריית <a href="../prices.html#cat-${post.bucket}" style="color:var(--brand-deep, #ff6a00);">${b.emoji} ${esc(b.label)}</a></p>`,
    `      <div class="blog-index-grid">`,
    targets.map(relatedCard).join('\n'),
    `      </div>`,
    `    </section>`,
    `    <!-- RELATED:END -->`,
  ].join('\n');
}

/**
 * מתכנן את בלוקי "מוצרים דומים" לכל הסקירות יחד, בשני שלבים:
 *   1. round-robin בתוך הדלי — פיזור אחיד, כל סקירה מקבלת עד 4 יוצאים.
 *   2. דליים קטנים (misc/kids) לא מספקים 4 — משלימים מהמאגר הגלובלי, כשהמועמדים
 *      ממוינים לפי מספר הקישורים הנכנסים שכבר צברו. זה מנתב את ההשלמות דווקא
 *      לסקירות הרעבות — בדיוק אלה שבדליים הקטנים — במקום לפזר אותן אקראית.
 * דטרמיניסטי לחלוטין (מיון לפי slug בשוויון), ולכן אידמפוטנטי.
 */
function planTargets(posts, byBucket, indexable) {
  const plan = new Map();
  const inbound = new Map(indexable.map((p) => [p.slug, 0]));

  // --- שלב 1
  for (const post of posts) {
    const pool = byBucket.get(post.bucket).filter((p) => !p.noindex);
    const out = [];
    if (pool.length > 1) {
      const i = pool.findIndex((p) => p.slug === post.slug);
      const base = i >= 0 ? i : 0;
      for (let k = 1; k < pool.length && out.length < RELATED_COUNT; k++) {
        const cand = pool[(base + k) % pool.length];
        if (cand.slug !== post.slug) out.push(cand);
      }
    }
    for (const t of out) inbound.set(t.slug, inbound.get(t.slug) + 1);
    plan.set(post.slug, out);
  }

  // --- שלב 2
  for (const post of posts) {
    const out = plan.get(post.slug);
    if (out.length >= RELATED_COUNT) continue;
    const seen = new Set([post.slug, ...out.map((p) => p.slug)]);
    const cands = indexable
      .filter((p) => !seen.has(p.slug))
      .sort((a, b) => inbound.get(a.slug) - inbound.get(b.slug) || (a.slug < b.slug ? -1 : 1));
    for (const cand of cands) {
      if (out.length >= RELATED_COUNT) break;
      out.push(cand);
      inbound.set(cand.slug, inbound.get(cand.slug) + 1);
    }
  }

  // --- שלב 3: איזון נכנסים
  // סה"כ הקישורים היוצאים (153×4) גדול ממכפלת הסקירות המאונדקסות ב-4 (148×4),
  // ולכן לכל גירעון קיים בהכרח עודף במקום אחר. מעבירים קישור מיעד רווי אל
  // סקירה רעבה, עד שאין גירעונות. סדר קבוע ⇒ אידמפוטנטי.
  const bySlug = new Map(indexable.map((p) => [p.slug, p]));
  for (let pass = 0; pass < 50; pass++) {
    const deficits = indexable
      .filter((p) => inbound.get(p.slug) < RELATED_COUNT)
      .sort((a, b) => inbound.get(a.slug) - inbound.get(b.slug) || (a.slug < b.slug ? -1 : 1));
    if (!deficits.length) break;
    let moved = 0;
    for (const p of deficits) {
      if (inbound.get(p.slug) >= RELATED_COUNT) continue;
      for (const donor of posts) {
        if (donor.slug === p.slug) continue;
        const out = plan.get(donor.slug);
        if (out.some((x) => x.slug === p.slug)) continue;
        const idx = out.findIndex((t) => inbound.get(t.slug) > RELATED_COUNT);
        if (idx < 0) continue;
        inbound.set(out[idx].slug, inbound.get(out[idx].slug) - 1);
        out[idx] = bySlug.get(p.slug);
        inbound.set(p.slug, inbound.get(p.slug) + 1);
        moved++;
        break;
      }
    }
    if (!moved) {
      warnings.push('לא ניתן היה לאזן את כל הקישורים הנכנסים ל-4');
      break;
    }
  }

  return plan;
}

// -------------------------------------------------------- guides-block build

const GUIDES_COUNT = 3;

/**
 * מתכנן את בלוק "מאמרים קשורים" — 3 מדריכים לכל סקירה:
 *   1. מדריך תמטי אחד לפי הדלי (guides.byBucket).
 *   2. שני מקומות שמתמלאים מהמדריך עם הכי מעט קישורים נכנסים עד כה.
 * מכיוון שהמונה מצטבר תוך כדי, ההשלמה מתרחקת מעצמה מהמדריכים שקיבלו הרבה
 * קישורים תמטיים. זה מחליף את שלושת הקישורים הקשיחים שהיו בכל 155 הסקירות
 * ורוכזו על eich-ladaat / mekhs-umaam / hamutzarim.
 * posts ממוין לפי slug ⇒ דטרמיניסטי ⇒ אידמפוטנטי.
 */
function planGuides(posts) {
  const inbound = new Map(GUIDES.map((g) => [g.slug, 0]));
  const plan = new Map();

  for (const post of posts) {
    const out = [];
    const theme = GUIDE_BY_BUCKET[post.bucket];
    if (theme && GUIDE_BY_SLUG.has(theme)) {
      out.push(theme);
      inbound.set(theme, inbound.get(theme) + 1);
    } else if (theme) {
      warnings.push(`guides.byBucket מפנה ל-slug לא קיים: "${theme}" (דלי ${post.bucket})`);
    }

    while (out.length < GUIDES_COUNT) {
      const cand = GUIDES.filter((g) => !out.includes(g.slug)).sort(
        (a, b) => inbound.get(a.slug) - inbound.get(b.slug) || (a.slug < b.slug ? -1 : 1)
      )[0];
      if (!cand) break;
      out.push(cand.slug);
      inbound.set(cand.slug, inbound.get(cand.slug) + 1);
    }

    plan.set(post.slug, out);
  }

  return { plan, inbound };
}

function guideCard(slug) {
  const g = GUIDE_BY_SLUG.get(slug);
  return [
    `        <a class="blog-index-card" href="${g.slug}.html">`,
    `          <div class="blog-card-body" style="padding:20px;">`,
    `            <div class="blog-index-card__cat">${g.cat}</div>`,
    `            <h3 class="blog-index-card__title">${g.title}</h3>`,
    `            <div class="blog-index-card__footer"><span class="blog-index-card__read">קריאה: ${g.read} ←</span></div>`,
    `          </div>`,
    `        </a>`,
  ].join('\n');
}

function guidesBlock(slugs) {
  return [
    `    <!-- GUIDES:START -->`,
    `    <section class="section" style="max-width:860px;margin:0 auto 64px;">`,
    `      <h2 style="font-family:Rubik,sans-serif;font-size:1.25rem;margin-bottom:24px;">מאמרים קשורים</h2>`,
    `      <div class="blog-index-grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr));">`,
    slugs.map(guideCard).join('\n'),
    `      </div>`,
    `    </section>`,
    `    <!-- GUIDES:END -->`,
  ].join('\n');
}

// --------------------------------------------------------- picks-block build

/**
 * הסקירות שגוגל טרם אינדקס, לפי הארטיפקט ש-tools/gsc_monitor.py כותב.
 * הקובץ אופציונלי בכוונה: ה-GitHub Action רץ גם בלעדיו, ואז התעדוף נופל
 * לספירת קישורים נכנסים בלבד. לעולם לא לזרוק כאן — בנייה חייבת לעבור.
 */
function loadNotIndexed() {
  if (!fs.existsSync(INDEX_STATUS)) {
    warnings.push('tools/index-status.json חסר — תעדוף PICKS לפי קישורים נכנסים בלבד');
    return new Set();
  }
  try {
    const d = JSON.parse(readFile(INDEX_STATUS));
    return new Set(d.notIndexed || []);
  } catch (e) {
    warnings.push(`tools/index-status.json לא נקרא (${e.message}) — תעדוף לפי קישורים נכנסים`);
    return new Set();
  }
}

/** היפוך guides.byBucket: מדריך → הדליים שמפנים אליו. */
function bucketsByGuide() {
  const out = new Map();
  for (const [bucket, slug] of Object.entries(GUIDE_BY_BUCKET)) {
    if (!out.has(slug)) out.set(slug, []);
    out.get(slug).push(bucket);
  }
  return out;
}

/**
 * מתכנן לכל מדריך 6 סקירות. סדר המועמדים:
 *   1. סקירות שגוגל טרם אינדקס — הן הסיבה שהבלוק קיים.
 *   2. פחות קישורים נכנסים מבלוקי PICKS עד כה — round-robin אמיתי, כך שאף
 *      סקירה לא מקבלת שני מדריכים לפני שכולן קיבלו אחד.
 *   3. slug (שובר שוויון קבוע ⇒ אידמפוטנטי).
 * מדריך שמשויך לדליים מקבל קודם מהדליים שלו — הרלוונטיות התמטית קודמת —
 * ורק אם אין די סקירות שם, מושלם מהמאגר הגלובלי.
 */
function planPicks(guideSlugs, byBucket, indexable) {
  const owned = bucketsByGuide();
  const inbound = new Map(indexable.map((p) => [p.slug, 0]));
  const plan = new Map();

  const rank = (a, b) =>
    (NOT_INDEXED.has(a.slug) ? 0 : 1) - (NOT_INDEXED.has(b.slug) ? 0 : 1) ||
    inbound.get(a.slug) - inbound.get(b.slug) ||
    (a.slug < b.slug ? -1 : 1);

  for (const slug of [...guideSlugs].sort()) {
    const themed = (owned.get(slug) || [])
      .flatMap((b) => byBucket.get(b) || [])
      .filter((p) => !p.noindex);
    const out = [];
    const seen = new Set();
    for (const pool of [themed, indexable]) {
      for (const cand of [...pool].sort(rank)) {
        if (out.length >= PICKS_COUNT) break;
        if (seen.has(cand.slug)) continue;
        seen.add(cand.slug);
        out.push(cand);
        inbound.set(cand.slug, inbound.get(cand.slug) + 1);
      }
    }
    plan.set(slug, out);
  }
  return { plan, inbound };
}

function picksBlock(targets) {
  return [
    `    <!-- PICKS:START -->`,
    `    <section class="section" style="max-width:860px;margin:0 auto 48px;">`,
    `      <h2 style="font-family:Rubik,sans-serif;font-size:1.25rem;margin-bottom:8px;">סקירות מוצרים שכדאי לראות</h2>`,
    `      <p style="color:#4d5a70;font-size:.9rem;margin:0 0 24px;">מחיר באמזון מול ישראל, מכס ומשלוח — <a href="../prices.html" style="color:var(--brand-deep, #ff6a00);">כל הסקירות ←</a></p>`,
    `      <div class="blog-index-grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr));">`,
    targets.map(relatedCard).join('\n'),
    `      </div>`,
    `    </section>`,
    `    <!-- PICKS:END -->`,
  ].join('\n');
}

/** מזריק/מחליף את בלוק ה-PICKS במדריך. אינו נוגע בגוף הטקסט. */
function rewriteGuide(html, targets) {
  const block = picksBlock(targets);
  if (/<!-- PICKS:START -->/.test(html)) {
    return html.replace(/[ \t]*<!-- PICKS:START -->[\s\S]*?<!-- PICKS:END -->/, () => block);
  }
  // הזרקה ראשונה: אחרי </article>, לפני סקשן "מאמרים קשורים" של המדריך
  if (/\n[ \t]*<!-- Related Articles -->/.test(html)) {
    return html.replace(/\n([ \t]*<!-- Related Articles -->)/, (_, tail) =>
      '\n' + block + '\n\n' + tail);
  }
  return html.replace(/\n[ \t]*<\/main>/, () => '\n' + block + '\n  </main>');
}

// -------------------------------------------------------------- breadcrumbs

function breadcrumbHtml(post) {
  const b = BUCKET_BY_ID.get(post.bucket);
  return [
    `        <nav class="blog-breadcrumb" aria-label="פירורי לחם">`,
    `          <a href="/">דף הבית</a>`,
    `          <span aria-hidden="true">›</span>`,
    `          <a href="../prices.html">סקירות מוצרים</a>`,
    `          <span aria-hidden="true">›</span>`,
    `          <a href="../prices.html#cat-${post.bucket}">${esc(b.label)}</a>`,
    `          <span aria-hidden="true">›</span>`,
    `          <span aria-current="page">${esc(post.crumbName)}</span>`,
    `        </nav>`,
  ].join('\n');
}

/** מחליף את שלושת הפריטים ב-BreadcrumbList בארבעה, בהתאמה ל-breadcrumb הגלוי. */
function rewriteBreadcrumbJsonLd(html, post) {
  const b = BUCKET_BY_ID.get(post.bucket);
  const items = [
    { name: 'דף הבית', item: 'https://www.amzfreeil.com/' },
    { name: 'סקירות מוצרים', item: 'https://www.amzfreeil.com/prices.html' },
    { name: b.label, item: `https://www.amzfreeil.com/prices.html#cat-${post.bucket}` },
    {
      name: post.crumbName,
      item: `https://www.amzfreeil.com/blog/${post.slug}.html`,
    },
  ];
  const body = items
    .map((it, i) =>
      [
        `      {`,
        `        "@type": "ListItem",`,
        `        "position": ${i + 1},`,
        `        "name": ${jsonStr(it.name)},`,
        `        "item": ${jsonStr(it.item)}`,
        `      }`,
      ].join('\n')
    )
    .join(',\n');

  const re = /"@type":\s*"BreadcrumbList",\s*"itemListElement":\s*\[[\s\S]*?\]\s*\}/;
  if (!re.test(html)) {
    warnings.push(`לא נמצא BreadcrumbList ב-${post.slug}`);
    return html;
  }
  return html.replace(
    re,
    () =>
      '"@type": "BreadcrumbList",\n    "itemListElement": [\n' + body + '\n    ]\n  }'
  );
}

// ------------------------------------------------------------- post rewrites

const OLD_RELATED_RE =
  /\n[ \t]*<section class="section" style="max-width:860px;margin:0 auto 64px;">\s*\n[ \t]*<h2[^>]*>מאמרים קשורים<\/h2>[\s\S]*?\n[ \t]*<\/section>/;

function rewritePost(post, targets, guideSlugs) {
  let html = post.html;

  // 1. breadcrumb גלוי
  html = html.replace(
    /[ \t]*<nav class="blog-breadcrumb"[\s\S]*?<\/nav>/,
    breadcrumbHtml(post)
  );

  // 2. BreadcrumbList ב-JSON-LD
  html = rewriteBreadcrumbJsonLd(html, post);

  // 3. קישור מכס שבור — ../ מתוך /blog/ נותן 404
  html = html.replace(
    /href="\.\.\/mekhs-umaam-amazon-israel\.html"/g,
    'href="mekhs-umaam-amazon-israel.html"'
  );

  // 4. בלוק "מוצרים דומים"
  const block = relatedBlock(post, targets);
  if (/<!-- RELATED:START -->/.test(html)) {
    html = html.replace(
      /[ \t]*<!-- RELATED:START -->[\s\S]*?<!-- RELATED:END -->/,
      block
    );
  } else if (OLD_RELATED_RE.test(html)) {
    // מוסיפים לפני סקשן "מאמרים קשורים" הקיים — הוא נשאר, הוא מקשר למדריכים
    html = html.replace(OLD_RELATED_RE, (m) => '\n' + block + m);
  } else {
    html = html.replace(/\n[ \t]*<\/main>/, '\n' + block + '\n  </main>');
  }

  // 5. בלוק "מאמרים קשורים" (מדריכים). בפוסטים ישנים הוא קיים בלי מרקרים —
  //    הריצה הראשונה מחליפה אותו בגרסה עטופה, ומכאן הוא מנוהל כמו RELATED.
  const gblock = guidesBlock(guideSlugs);
  if (/<!-- GUIDES:START -->/.test(html)) {
    html = html.replace(/[ \t]*<!-- GUIDES:START -->[\s\S]*?<!-- GUIDES:END -->/, () => gblock);
  } else if (OLD_RELATED_RE.test(html)) {
    html = html.replace(OLD_RELATED_RE, () => '\n' + gblock);
  } else {
    html = html.replace(/\n[ \t]*<\/main>/, () => '\n' + gblock + '\n  </main>');
  }

  return html;
}

// ------------------------------------------------------------- prices.html

const HUB_START = '    <!-- HUB:START -->';
const HUB_END = '    <!-- HUB:END -->';

/** חותך כרטיס price-card שלם (כולל הערת הכותרת שמעליו) מתוך prices.html. */
function extractCards(html) {
  const cards = [];
  const re = /<div class="price-card">/g;
  let m;
  while ((m = re.exec(html))) {
    // סוף: הסריקה קדימה עד שסוגרים את ה-div
    const scan = /<div\b|<\/div>/g;
    scan.lastIndex = m.index;
    let depth = 0;
    let end = -1;
    let t;
    while ((t = scan.exec(html))) {
      depth += t[0] === '</div>' ? -1 : 1;
      if (depth === 0) {
        end = t.index + t[0].length;
        break;
      }
    }
    if (end === -1) throw new Error('prices.html: כרטיס לא סגור סביב offset ' + m.index);

    // התחלה: תחילת השורה, ואם יש הערה בשורה שמעל — כוללים אותה
    let start = html.lastIndexOf('\n', m.index) + 1;
    const prevLineStart = html.lastIndexOf('\n', start - 2) + 1;
    const prevLine = html.slice(prevLineStart, start - 1);
    if (/^\s*<!--[\s\S]*-->\s*$/.test(prevLine)) start = prevLineStart;

    const text = html.slice(start, end);
    const slug = (text.match(/href="blog\/([^"]+)\.html"/) || [, ''])[1];
    cards.push(parseCard(slug, text));
    re.lastIndex = end;
  }
  return cards;
}

// ---- כרטיס קומפקטי ----
// הקטלוג עונה "איפה כדאי לקנות את הדגם הזה?". המחירים, המקור, התאריך, האחריות וקישור
// השותפים חיים רק בסקירה המלאה — כדי לעדכן השוואה במקום אחד. כאן: תמונה, שם, שורת מסקנה
// וכפתור לסקירה.
// תאימות ל-backend (blog_utils.py): strip_price_cards דורש פתיח מדויק `<div class="price-card">`
// בהזחה של 6 רווחים, הערה בשורה שמעליו וסגירה ב-`\n      </div>`. לכן ה-data-* יושבים על
// .price-card-body ולא על הכרטיס עצמו. כרטיס בפורמט הישן (עם טבלה) שה-backend מוסיף
// מומר כאן בריצה הבאה.

const VERDICT_TEXT = {
  amazon: 'בבדיקה האחרונה: זול יותר באמזון',
  israel: 'בבדיקה האחרונה: זול יותר בארץ',
  similar: 'בבדיקה האחרונה: מחיר דומה באמזון ובארץ',
  // לא "בלעדי לאמזון" — רק שלא מצאנו מוכר ישראלי
  none: 'לא מצאנו מוכר בארץ בבדיקה שלנו',
};

function shekels(cell) {
  const m = String(cell).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? parseFloat(m[0]) : NaN;
}

function parseCard(slug, text) {
  const pick = (re) => (text.match(re) || [, ''])[1];
  const title = unesc(
    pick(/<h[23] class="price-card-title">([\s\S]*?)<\/h[23]>/).replace(/<[^>]+>/g, '').trim()
  );
  const img = unesc(pick(/<img src="([^"]+)"/));
  const body = text.match(/<div class="price-card-body"([^>]*)>/);
  const attrs = body ? body[1] : '';
  let asin = (attrs.match(/data-asin="([^"]*)"/) || [, ''])[1];
  let verdict = (attrs.match(/data-verdict="([^"]*)"/) || [, ''])[1];

  if (!asin) asin = pick(/amazon\.com\/dp\/([A-Z0-9]{10})/);
  if (!verdict) {
    if (/בישראל \(הזול ביותר\)/.test(text)) {
      const il = shekels(pick(/בישראל \(הזול ביותר\)<\/td><td>([^<]*)</));
      const amz = shekels(pick(/<tr class="amazon-row"><td>אמזון[^<]*<\/td><td>([^<]*)</));
      if (isNaN(il) || isNaN(amz)) verdict = 'similar';
      else if (Math.abs(il - amz) <= Math.max(il, amz) * 0.03) verdict = 'similar';
      else verdict = amz < il ? 'amazon' : 'israel';
    } else {
      verdict = 'none';
    }
  }
  if (!VERDICT_TEXT[verdict]) throw new Error(`prices.html: verdict לא מוכר "${verdict}" ב-${slug}`);
  return { slug, title, img, asin, verdict, market: verdict === 'none' ? 'none' : 'il' };
}

function renderCard(c) {
  const href = `blog/${c.slug}.html`;
  return [
    `      <!-- ${c.title.replace(/--/g, '—')} -->`,
    `      <div class="price-card">`,
    `        <div class="price-card-img">`,
    `          <a href="${href}">`,
    `            <img src="${esc(c.img)}" alt="${esc(c.title)}" width="110" height="110" loading="lazy" />`,
    `          </a>`,
    `        </div>`,
    `        <div class="price-card-body" data-asin="${esc(c.asin)}" data-market="${c.market}" data-verdict="${c.verdict}">`,
    `          <h3 class="price-card-title">${esc(c.title)}</h3>`,
    `          <p class="price-card-verdict v-${c.verdict === 'none' ? 'none' : c.verdict === 'israel' ? 'israel' : 'amazon'}">${VERDICT_TEXT[c.verdict]}</p>`,
    `          <div class="price-card-footer">`,
    `            <a href="${href}" class="btn-review">לסקירה ולהשוואה ←</a>`,
    // כפתור שותפים בלי מחיר (לא מתיישן). מושמט כשהמסקנה "זול יותר בארץ".
    ...(c.asin && c.verdict !== 'israel'
      ? [`            <a href="https://www.amazon.com/dp/${esc(c.asin)}?tag=amzfreeil-pr-20" target="_blank" rel="noopener sponsored nofollow" class="btn-amazon">לאמזון ←</a>`]
      : []),
    `          </div>`,
    `        </div>`,
    `      </div>`,
  ].join('\n');
}

const TABS = [
  {
    id: 'il',
    label: 'אמזון מול ישראל',
    desc: 'דגמים שמצאנו גם בחנות בארץ. בכל סקירה: המחיר בשני המקומות, מקור המחיר, תאריך הבדיקה, משלוח, מסים ואחריות.',
  },
  {
    id: 'none',
    label: 'לא מצאנו בארץ',
    desc: 'דגמים שלא מצאנו אצל מוכר ישראלי בבדיקה שלנו. זה לא אומר שהם בלעדיים לאמזון.',
  },
];

function buildHub(cards, posts) {
  const bySlug = new Map(posts.map((p) => [p.slug, p]));
  const orphanCards = [];
  // tab → bucket → cards
  const grid = new Map(TABS.map((t) => [t.id, new Map(BUCKETS.map((b) => [b.id, []]))]));

  for (const card of cards) {
    const post = bySlug.get(card.slug);
    if (!post) orphanCards.push(card.slug);
    const bucket = post ? post.bucket : 'misc';
    grid.get(card.market).get(bucket).push(card);
  }

  // העוגן #cat-x (מהפירורים בסקירות) מוצמד לסקשן הראשון של הקטגוריה — בלשונית ההשוואה
  // אם יש בה מהקטגוריה, אחרת בלשונית השנייה. בלי JS הוא קופץ לשם; עם JS הוא מסנן לקטגוריה.
  const anchorOwner = new Map();
  for (const t of TABS)
    for (const b of BUCKETS)
      if (grid.get(t.id).get(b.id).length && !anchorOwner.has(b.id)) anchorOwner.set(b.id, t.id);

  const total = (bid) => TABS.reduce((n, t) => n + grid.get(t.id).get(bid).length, 0);
  const activeAll = BUCKETS.filter((b) => total(b.id) > 0);

  const tools = [
    `    <div class="hub-tools" data-hub-tools hidden>`,
    `      <div class="hub-tabs" role="tablist" aria-label="סוג ההשוואה">`,
    ...TABS.map(
      (t, i) =>
        `        <button type="button" class="hub-tab" role="tab" id="hub-tab-${t.id}" aria-controls="tab-${t.id}" aria-selected="${i === 0}" data-tab="${t.id}">${esc(t.label)} <span>${[...grid.get(t.id).values()].reduce((n, a) => n + a.length, 0)}</span></button>`
    ),
    `      </div>`,
    `      <input type="search" id="hub-search" class="hub-search" aria-label="חיפוש לפי שם הדגם" placeholder="חיפוש לפי שם הדגם…" autocomplete="off" />`,
    `      <p class="hub-count" aria-live="polite"></p>`,
    `    </div>`,
  ].join('\n');

  const nav = [
    `    <nav class="hub-nav" aria-label="קטגוריות סקירות">`,
    ...activeAll.map(
      (b) =>
        `      <a href="#cat-${b.id}" data-cat="${b.id}">${b.emoji} ${esc(b.label)} <span>${total(b.id)}</span></a>`
    ),
    `    </nav>`,
  ].join('\n');

  const ordered = [];
  const panels = TABS.map((t) => {
    const active = BUCKETS.filter((b) => grid.get(t.id).get(b.id).length > 0);
    const count = active.reduce((n, b) => n + grid.get(t.id).get(b.id).length, 0);
    const sections = active
      .map((b) => {
        const list = grid.get(t.id).get(b.id);
        ordered.push(...list);
        const id = anchorOwner.get(b.id) === t.id ? `cat-${b.id}` : `cat-${b.id}-${t.id}`;
        return [
          ``,
          `    <section class="hub-section" id="${id}" data-cat="${b.id}">`,
          `      <h3 class="hub-section-title">${b.emoji} ${esc(b.label)}</h3>`,
          `      <div class="prices-grid">`,
          ``,
          list.map(renderCard).join('\n\n'),
          ``,
          `      </div>`,
          `    </section>`,
        ].join('\n');
      })
      .join('\n');
    return [
      ``,
      `    <div class="hub-panel" id="tab-${t.id}" role="tabpanel" aria-labelledby="hub-tab-${t.id}" data-tab="${t.id}">`,
      `    <h2 class="hub-panel-title">${esc(t.label)} <span>(${count})</span></h2>`,
      `    <p class="hub-panel-desc">${esc(t.desc)}</p>`,
      sections,
      ``,
      `    <p class="hub-empty" hidden>לא נמצאו דגמים שמתאימים לחיפוש בלשונית הזאת.</p>`,
      `    </div>`,
    ].join('\n');
  }).join('\n');

  return {
    html: [HUB_START, tools, nav, panels, HUB_END].join('\n'),
    ordered,
    orphanCards,
  };
}

/** ItemList עם קישור לכל סקירה — נותן לגוגל את הרשימה המלאה בעמוד אחד. */
function buildCollectionSchema(cards, posts) {
  const bySlug = new Map(posts.map((p) => [p.slug, p]));
  const listed = cards.filter((c) => bySlug.has(c.slug) && !bySlug.get(c.slug).noindex);
  // שורה אחת לפריט — 148 פריטים בפורמט מלא הוסיפו ~40KB לעמוד שכבר גדול.
  // גוגל מסתפק ב-url ב-ItemList מסוג "רשימת עמודים".
  const elements = listed
    .map(
      (c, i) =>
        `        { "@type": "ListItem", "position": ${i + 1}, "url": "https://www.amzfreeil.com/blog/${bySlug.get(c.slug).slug}.html" }`
    )
    .join(',\n');

  return [
    `  <script type="application/ld+json">`,
    `  {`,
    `    "@context": "https://schema.org",`,
    `    "@type": "CollectionPage",`,
    `    "name": "סקירות מוצרים: אמזון מול ישראל",`,
    `    "url": "https://www.amzfreeil.com/prices.html",`,
    `    "description": "קטלוג סקירות מוצרים באמזון לפי קטגוריה, כולל השוואת מחיר לישראל, מע\\"מ ייבוא ומשלוח חינם.",`,
    `    "inLanguage": "he-IL",`,
    `    "isPartOf": { "@type": "WebSite", "name": "AMZ Free Ship Alert", "url": "https://www.amzfreeil.com/" },`,
    `    "mainEntity": {`,
    `      "@type": "ItemList",`,
    `      "numberOfItems": ${listed.length},`,
    `      "itemListElement": [`,
    elements,
    `      ]`,
    `    }`,
    `  }`,
    `  </script>`,
  ].join('\n');
}

const HUB_CSS = `
    /* --- HUB (נבנה ע"י tools/build-internal-links.js) --- */
    .hub-nav {
      max-width: 1020px;
      margin: 0 auto 36px;
      padding: 0 16px;
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      justify-content: center;
    }
    .hub-nav a {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: #fff;
      border: 1.5px solid rgba(23,32,51,.12);
      border-radius: 999px;
      padding: 7px 14px;
      font-size: .85rem;
      font-weight: 600;
      color: #172033;
      text-decoration: none;
      transition: border-color .15s, transform .15s;
    }
    .hub-nav a:hover { border-color: #ff9900; transform: translateY(-1px); }
    .hub-nav a span {
      background: rgba(255,153,0,.14);
      color: #8a5200;
      border-radius: 999px;
      padding: 1px 7px;
      font-size: .75rem;
    }
    .hub-section { scroll-margin-top: 120px; }
    .hub-section-title {
      font-family: Rubik, sans-serif;
      font-size: 1.3rem;
      font-weight: 800;
      color: #172033;
      max-width: 1020px;
      margin: 0 auto 16px;
      padding: 0 16px;
    }
    .hub-section .prices-grid { margin-bottom: 40px; }
`;

const HUB_TABS_CSS = `
    /* --- HUB TABS (נבנה ע"י tools/build-internal-links.js) --- */
    .hub-tools { max-width: 1020px; margin: 0 auto 18px; padding: 0 16px; }
    .hub-tabs { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; margin-bottom: 14px; }
    .hub-tab {
      font: inherit; font-weight: 700; font-size: .95rem; cursor: pointer;
      background: #fff; color: #172033;
      border: 1.5px solid rgba(23,32,51,.15); border-radius: 999px; padding: 9px 18px;
    }
    .hub-tab[aria-selected="true"] { background: #172033; color: #fff; border-color: #172033; }
    .hub-search {
      display: block; width: 100%; max-width: 420px; margin: 0 auto 8px;
      font: inherit; font-size: 1rem; padding: 10px 14px;
      border: 1.5px solid rgba(23,32,51,.15); border-radius: 10px; background: #fff;
    }
    .hub-count { text-align: center; color: #4d5a70; font-size: .85rem; margin: 0; }
    .hub-panel-title {
      font-family: Rubik, sans-serif; font-size: 1.5rem; font-weight: 800; color: #172033;
      max-width: 1020px; margin: 8px auto 6px; padding: 0 16px; text-align: center;
    }
    .hub-panel-desc { max-width: 680px; margin: 0 auto 20px; padding: 0 16px; text-align: center; color: #4d5a70; font-size: .92rem; }
    .js-hub .hub-panel-title { display: none; }
    .hub-nav a.is-active { border-color: #172033; background: #172033; color: #fff; }
    .hub-nav a.is-active span { background: rgba(255,255,255,.2); color: #fff; }
    .hub-empty { text-align: center; color: #4d5a70; margin: 10px auto 40px; }
    .price-card-verdict { font-size: .9rem; font-weight: 600; color: #172033; margin: 6px 0 12px; line-height: 1.5; }
    .price-card-verdict.v-amazon::before { content: "🛒 "; }
    .price-card-verdict.v-israel::before { content: "🇮🇱 "; }
    .price-card-verdict.v-none { color: #4d5a70; font-weight: 500; }
    .hub-tools[hidden], .hub-panel[hidden], .hub-section[hidden], .price-card[hidden], .hub-nav a[hidden], .hub-empty[hidden] { display: none !important; }
    h3.price-card-title { font-size: 1rem; }
`;

function rewritePrices(posts) {
  const original = readFile(PRICES);
  let html = original;

  const hasMarkers = html.includes(HUB_START);
  const region = hasMarkers
    ? html.slice(html.indexOf(HUB_START), html.indexOf(HUB_END) + HUB_END.length)
    : null;

  const cards = extractCards(region !== null ? region : html);
  const hub = buildHub(cards, posts);

  if (hasMarkers) {
    html =
      html.slice(0, html.indexOf(HUB_START)) +
      hub.html +
      html.slice(html.indexOf(HUB_END) + HUB_END.length);
  } else {
    // ריצה ראשונה: מחליפים את ה-.prices-grid השטוח היחיד באזור המסומן
    const gridStart = html.indexOf('    <div class="prices-grid">');
    if (gridStart === -1) throw new Error('prices.html: לא נמצא .prices-grid');
    const scan = /<div\b|<\/div>/g;
    scan.lastIndex = gridStart;
    let depth = 0;
    let end = -1;
    let t;
    while ((t = scan.exec(html))) {
      depth += t[0] === '</div>' ? -1 : 1;
      if (depth === 0) {
        end = t.index + t[0].length;
        break;
      }
    }
    if (end === -1) throw new Error('prices.html: .prices-grid לא סגור');
    html = html.slice(0, gridStart) + hub.html + html.slice(end);
  }

  // סכמה: WebPage → CollectionPage + ItemList (ומתעדכן בכל ריצה).
  // הסדר נלקח מהכרטיסים אחרי הקיבוץ, כדי שהוא יתאים לסדר בעמוד כבר בריצה הראשונה.
  const orderedCards = hub.ordered;
  const schema = buildCollectionSchema(orderedCards, posts);
  html = html.replace(
    /[ \t]*<script type="application\/ld\+json">\s*\n\s*\{\s*\n\s*"@context"[\s\S]*?<\/script>/,
    schema
  );

  // CSS של ההאב — מוזרק פעם אחת בלבד
  if (!html.includes('.hub-nav {')) {
    html = html.replace(/\n(\s*)\.prices-grid \{/, HUB_CSS + '\n$1.prices-grid {');
  }
  // CSS הלשוניות — בלוק נפרד, מוחלף כולו בכל ריצה (כך ששינוי כאן מגיע לעמוד)
  const tabsCssRe = /\r?\n    \/\* --- HUB TABS [\s\S]*?h3\.price-card-title \{[^}]*\}\r?\n/;
  if (tabsCssRe.test(html)) html = html.replace(tabsCssRe, () => HUB_TABS_CSS);
  else html = html.replace(/\n(\s*)\.prices-grid \{/, HUB_TABS_CSS + '\n$1.prices-grid {');

  return { html, hub, cards };
}

// ---------------------------------------------------------- blog/index.html

const HEBREW_MONTHS = [
  'ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני',
  'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר',
];

/**
 * מעדכן את ה-eyebrow ב-blog/index.html: "📖 N מדריכים מעשיים — עדכון <חודש> <שנה>".
 * N נספר מ-guides.catalog (מקור האמת היחיד — לא מ-EDITORIAL, שכולל גם index).
 * החודש/שנה נגזרים מתאריך ריצת הבנייה (ה-Action רץ ב-push ובעוד cron חודשי,
 * כדי שהתאריך יתעדכן גם בלי פוסט חדש).
 */
function updateBlogBadge(changed) {
  if (!fs.existsSync(BLOG_INDEX)) {
    warnings.push('blog/index.html חסר — לא ניתן לעדכן את ה-eyebrow');
    return;
  }
  const html = readFile(BLOG_INDEX);
  const now = new Date();
  const label = `📖 ${GUIDES.length} מדריכים מעשיים — עדכון ${HEBREW_MONTHS[now.getMonth()]} ${now.getFullYear()}`;
  const re = /(<p class="eyebrow">)[^<]*(<\/p>)/;
  if (!re.test(html)) {
    warnings.push('blog/index.html: לא נמצא <p class="eyebrow"> — ה-badge לא עודכן');
    return;
  }
  const next = html.replace(re, (_, open, close) => `${open}${esc(label)}${close}`);
  writeIfChanged(BLOG_INDEX, next, changed);
}

// -------------------------------------------------------------------- main

// ------------------------------------------------------ dead review links

/**
 * מנקה אזכורים של סקירות שנמחקו (בדיקת קטלוג מוחקת blog/{slug}.html דרך
 * ה-API של GitHub, וה-push הזה מריץ את ה-Action הזה מיד). רץ לפני
 * scanPosts כדי שהשלבים הבאים יקראו את התוכן המנוקה.
 *   1. כרטיס <a class="blog-index-card"> לסקירה חסרה — נמחק כולו.
 *   2. <li> שמכיל קישור לסקירה חסרה — נמחק כולו (זו שורת מוצר).
 *   3. כל קישור אחר לסקירה חסרה — הקישור מוסר, הטקסט נשאר.
 *   4. מה שהתרוקן אחרי זה: grid ריק (+ פסקת "דוגמאות מהסקירות" שלפניו),
 *      <ul> ריק, ו-section.blog-takeaway שנשאר בלי רשימה — נמחקים.
 * כל הסרה נכנסת ל-warnings → מייל לאדמין, כדי לכתוב מחדש את הטקסט.
 * prices.html מטופל ב-rewritePrices (orphanCards) ולא כאן.
 */
function pruneDeadReviewLinks(changed) {
  const files = [
    ...fs.readdirSync(BLOG_DIR).filter((f) => f.endsWith('.html')).map((f) => path.join(BLOG_DIR, f)),
    ...fs.readdirSync(ROOT).filter((f) => f.endsWith('.html')).map((f) => path.join(ROOT, f)),
  ].filter((p) => p !== PRICES);

  const isDead = (file, href) => {
    let h = href.replace(/^https?:\/\/(www\.)?amzfreeil\.com\//, '/').split(/[?#]/)[0];
    if (!h.endsWith('.html') || /^[a-z]+:/i.test(h)) return false;
    const abs = h.startsWith('/') ? path.join(ROOT, h) : path.resolve(path.dirname(file), h);
    if (path.dirname(abs) !== BLOG_DIR) return false;
    return !fs.existsSync(abs);
  };
  const slugOf = (href) => href.split(/[?#]/)[0].replace(/^.*\//, '').replace(/\.html$/, '');

  for (const file of files) {
    const orig = readFile(file);
    let html = orig;
    const rel = path.relative(ROOT, file).replace(/\\/g, '/');
    const removed = [];

    // 1. כרטיסים
    html = html.replace(
      /[ \t]*<a\b[^>]*class="blog-index-card"[^>]*href="([^"]+)"[^>]*>[\s\S]*?<\/a>[ \t]*\r?\n?/g,
      (m, href) => (isDead(file, href) ? (removed.push(slugOf(href)), '') : m)
    );
    // 2. שורות רשימה
    html = html.replace(/[ \t]*<li\b[^>]*>(?:(?!<\/?li\b)[\s\S])*?<\/li>[ \t]*\r?\n?/g, (m) => {
      const dead = [...m.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((x) => x[1]).filter((h) => isDead(file, h));
      if (!dead.length) return m;
      dead.forEach((h) => removed.push(slugOf(h)));
      return '';
    });
    // 3. קישורים בתוך טקסט
    html = html.replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (m, href, inner) =>
      isDead(file, href) ? (removed.push(slugOf(href)), inner) : m
    );

    if (!removed.length) continue;

    // 4. מבנים שהתרוקנו
    for (let i = 0; i < 3; i++) {
      html = html
        .replace(
          /([ \t]*<p>\s*<strong>[^<]*דוגמאות מהסקירות[^<]*<\/strong>\s*<\/p>[ \t]*\r?\n)?[ \t]*<div class="blog-index-grid"[^>]*>\s*<\/div>[ \t]*\r?\n?/g,
          ''
        )
        .replace(/[ \t]*<section class="blog-takeaway"[^>]*>(?:(?!<\/?section\b)[\s\S])*?<ul>\s*<\/ul>(?:(?!<\/?section\b)[\s\S])*?<\/section>[ \t]*\r?\n?/g, '')
        .replace(/[ \t]*<ul>\s*<\/ul>[ \t]*\r?\n?/g, '');
    }

    if (writeIfChanged(file, html, changed)) {
      warnings.push(
        `${rel}: הוסרו אזכורים של סקירות שנמחקו (${[...new Set(removed)].join(', ')}) — לבדוק שהטקסט עדיין קריא`
      );
    }
  }
}

function main() {
  const changed = [];
  pruneDeadReviewLinks(changed);

  const posts = scanPosts();
  const indexable = posts.filter((p) => !p.noindex);

  const byBucket = new Map(BUCKETS.map((b) => [b.id, []]));
  for (const p of posts) byBucket.get(p.bucket).push(p);

  const plan = planTargets(posts, byBucket, indexable);
  const { plan: guidePlan, inbound: guideInbound } = planGuides(posts);

  // --- סקירות
  for (const post of posts) {
    const targets = plan.get(post.slug);
    const next = rewritePost(post, targets, guidePlan.get(post.slug));
    writeIfChanged(post.file, next, changed);
  }

  // --- מדריכים עריכתיים: בלוק PICKS בלבד
  const guideFiles = EDITORIAL_GUIDES.filter((slug) => {
    const abs = path.join(BLOG_DIR, `${slug}.html`);
    if (fs.existsSync(abs)) return true;
    warnings.push(`מדריך ב-editorial בלי קובץ: ${slug}`);
    return false;
  });
  const { plan: picksPlan, inbound: picksInbound } = planPicks(guideFiles, byBucket, indexable);
  for (const slug of guideFiles) {
    const abs = path.join(BLOG_DIR, `${slug}.html`);
    writeIfChanged(abs, rewriteGuide(readFile(abs), picksPlan.get(slug)), changed);
  }

  // --- prices.html
  const { html: pricesHtml, hub, cards } = rewritePrices(posts);
  writeIfChanged(PRICES, pricesHtml, changed);

  // --- blog/index.html: eyebrow badge (מספר מדריכים + חודש/שנה)
  updateBlogBadge(changed);

  // --- ארטיפקט אודיט
  const audit = {
    generatedBy: 'tools/build-internal-links.js',
    totals: {
      reviews: posts.length,
      indexable: indexable.length,
      noindex: posts.length - indexable.length,
      cardsInHub: cards.length,
    },
    buckets: BUCKETS.map((b) => ({
      id: b.id,
      label: b.label,
      posts: byBucket.get(b.id).map((p) => p.slug),
    })).filter((b) => b.posts.length),
    noindexDrafts: posts.filter((p) => p.noindex).map((p) => p.slug),
    guideInbound: Object.fromEntries(
      [...guideInbound.entries()].sort((a, b) => b[1] - a[1])
    ),
    picks: {
      guides: guideFiles.length,
      perGuide: PICKS_COUNT,
      notIndexedKnown: NOT_INDEXED.size,
      // כמה מהקישורים הלכו לסקירות שגוגל טרם אינדקס — זו מטרת הבלוק
      toNotIndexed: [...picksInbound.entries()]
        .filter(([slug, n]) => n > 0 && NOT_INDEXED.has(slug)).length,
      covered: [...picksInbound.entries()].filter(([, n]) => n > 0).length,
      byPost: Object.fromEntries(
        [...picksInbound.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      ),
    },
    missingFromHub: posts
      .filter((p) => !cards.some((c) => c.slug === p.slug))
      .map((p) => p.slug),
    keywordFallbacks,
    warnings,
  };
  writeIfChanged(AUDIT_FILE, JSON.stringify(audit, null, 2) + '\n', changed);

  // --- דוח
  console.log(`סקירות: ${posts.length} (מהן ${audit.totals.noindex} noindex)`);
  for (const b of audit.buckets) console.log(`  ${b.label}: ${b.posts.length}`);
  console.log('\nקישורים נכנסים למדריכים (בלוק "מאמרים קשורים"):');
  for (const [slug, n] of Object.entries(audit.guideInbound)) console.log(`  ${n}\t${slug}`);
  console.log(
    `\nבלוק PICKS: ${guideFiles.length} מדריכים × ${PICKS_COUNT} = ` +
      `${audit.picks.covered} סקירות קיבלו קישור, מהן ${audit.picks.toNotIndexed} לא מאונדקסות ` +
      `(מתוך ${NOT_INDEXED.size} ידועות)`
  );
  if (hub.orphanCards.length)
    console.log(`\nכרטיסים ב-prices.html בלי קובץ סקירה: ${hub.orphanCards.join(', ')}`);
  if (audit.missingFromHub.length)
    console.log(`סקירות שחסרות מ-prices.html: ${audit.missingFromHub.join(', ')}`);
  if (keywordFallbacks.length) {
    console.log('\nסווגו לפי מילת מפתח (אימוג\'י לא ממופה):');
    for (const f of keywordFallbacks)
      console.log(`  ~ ${f.slug}: "${f.emoji}" → ${f.bucket} (מילה: "${f.keyword}")`);
  }
  if (warnings.length) {
    console.log('\nאזהרות:');
    for (const w of warnings) console.log('  ! ' + w);
  }
  console.log(
    changed.length
      ? `\nעודכנו ${changed.length} קבצים.`
      : '\nאין שינויים (אידמפוטנטי).'
  );
}

main();
