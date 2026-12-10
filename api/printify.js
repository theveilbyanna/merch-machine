// api/printify.js — Merch Machine (Vercel serverless function)
// Takes a design image, measures it against each product's print area, places it,
// writes the listing copy with AI, creates the products in Printify, prices them for profit
// and publishes them. Owner-only: needs the ADMIN_KEY you chose at setup.
// Settings (Vercel → Settings → Environment Variables):
//   ADMIN_KEY       the password you type to unlock your Merch Machine
//   PRINTIFY_TOKEN  your Printify personal access token
//   LICENSE_CODE    the license code from your welcome page
//   BRAND_NAME      your brand or store name, used in your listings
//   BRAND_VIBE      optional: a few words about your style, e.g. "funny dog mom gifts"
//   BRAND_TAGS      optional: extra search tags for every product, comma separated
//   AI_MODEL        optional: the AI Gateway model that writes listings (default anthropic/claude-haiku-5.5)
// AI listing copy uses Vercel AI Gateway on your own Vercel account.
import crypto from 'node:crypto';
import { del } from '@vercel/blob';
import { licenseOk } from './_license.js';

const API = 'https://api.printify.com/v1';
const UA = 'MerchMachine/1.0';
const BRAND = String(process.env.BRAND_NAME || 'my shop').trim().slice(0, 60);
const VIBE = String(process.env.BRAND_VIBE || '').trim().slice(0, 160);

// What each product needs. profit is in cents on top of Printify's cost for every size.
export const PRESETS = {
  tee:      { label: 'T-shirt',   suffix: 'T-Shirt',    kind: 'apparel', search: ['Unisex Heavy Cotton Tee', 'Unisex Jersey Short Sleeve Tee'], colors: ['Black'], profit: 1000, fill: 0.8, tags: ['graphic tee', 'gift shirt'] },
  hoodie:   { label: 'Hoodie',    suffix: 'Hoodie',     kind: 'apparel', search: ['Unisex Heavy Blend™ Hooded Sweatshirt', 'Unisex Heavy Blend Hooded Sweatshirt'], colors: ['Black'], profit: 1500, fill: 0.84, tags: ['graphic hoodie', 'gift hoodie'] },
  crewneck: { label: 'Crewneck',  suffix: 'Sweatshirt', kind: 'apparel', search: ['Unisex Heavy Blend™ Crewneck Sweatshirt', 'Unisex Heavy Blend Crewneck Sweatshirt'], colors: ['Black'], profit: 1300, fill: 0.84, tags: ['graphic sweatshirt', 'gift sweatshirt'] },
  mug:      { label: 'Black mug', suffix: 'Black Mug',  kind: 'mug',     search: ['Black Mug (11oz, 15oz)', 'Black Mug 11oz', 'Black Mug', 'Accent Coffee Mug (11, 15oz)', 'Accent Coffee Mug'], colors: null, profit: 800, fill: 0.88, tags: ['coffee mug', 'gift mug'] },
  sticker:  { label: 'Sticker',   suffix: 'Sticker',    kind: 'sticker', search: ['Kiss-Cut Stickers', 'Die-Cut Stickers'], colors: null, profit: 250, fill: 1, tags: ['laptop sticker', 'vinyl sticker'], maxVariants: 4, wantsBadge: true },
  tote:     { label: 'Tote bag',  suffix: 'Tote Bag',   kind: 'apparel', search: ['Cotton Canvas Tote Bag', 'Canvas Tote Bag', 'Tote Bag'], colors: ['Black'], profit: 800, fill: 0.86, tags: ['tote bag', 'gift bag'] },
};
const PROVIDER_PRIORITY = ['monster digital', 'swiftpod', 'printify choice', 'print geek', 'duplium', 'district photo', 'sensaria', 'fulfill engine', 'textildruck europa'];
const BRAND_TAGS = String(process.env.BRAND_TAGS || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 6);

/* ───────── helpers ───────── */
function adminKey() { const k = String(process.env.ADMIN_KEY || ''); return k.length >= 8 ? k : ''; }
function isAdmin(req) {
  const key = adminKey(); const got = String(req.headers['x-admin-key'] || '');
  if (!key || got.length !== key.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(key)); } catch (e) { return false; }
}
let fetchImpl = (...a) => fetch(...a);
export function __setFetch(f) { fetchImpl = f; catalog = null; cache.clear(); storeCache = { at: 0, url: '', html: '' }; }

async function pf(path, opts = {}) {
  const token = process.env.PRINTIFY_TOKEN;
  if (!token) { const e = new Error('Printify isn’t connected yet. Add your Printify token first.'); e.status = 400; throw e; }
  const r = await fetchImpl(API + path, {
    method: opts.method || 'GET',
    headers: { Authorization: 'Bearer ' + token, 'User-Agent': UA, 'Content-Type': 'application/json;charset=utf-8' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
  if (!r.ok) {
    const msg = (json && (json.message || json.error || (json.errors && JSON.stringify(json.errors)))) || text.slice(0, 300) || ('Printify error ' + r.status);
    const e = new Error('Printify: ' + msg); e.status = r.status; e.details = json; throw e;
  }
  return json;
}
let catalog = null;
const cache = new Map();
async function cached(key, fn) { if (!cache.has(key)) cache.set(key, fn().catch((e) => { cache.delete(key); throw e; })); return cache.get(key); }

async function findBlueprint(preset) {
  if (!catalog) catalog = await pf('/catalog/blueprints.json');
  const list = Array.isArray(catalog) ? catalog : (catalog.data || []);
  const norm = (s) => String(s || '').toLowerCase().replace(/[™®]/g, '').replace(/\s+/g, ' ').trim();
  for (const want of preset.search) {
    const w = norm(want);
    const exact = list.find((b) => norm(b.title) === w);
    if (exact) return exact;
  }
  for (const want of preset.search) {
    const w = norm(want);
    const near = list.find((b) => norm(b.title).includes(w));
    if (near) return near;
  }
  return null;
}
async function resolvePreset(key) {
  return cached('preset:' + key, async () => {
    const preset = PRESETS[key];
    const bp = await findBlueprint(preset);
    if (!bp) throw Object.assign(new Error('Couldn’t find the ' + preset.label + ' in Printify’s catalog.'), { status: 404 });
    const providers = await pf(`/catalog/blueprints/${bp.id}/print_providers.json`);
    const plist = Array.isArray(providers) ? providers : (providers.data || []);
    let chosen = null;
    for (const name of PROVIDER_PRIORITY) { chosen = plist.find((p) => String(p.title).toLowerCase().includes(name)); if (chosen) break; }
    if (!chosen) chosen = plist[0];
    if (!chosen) throw Object.assign(new Error('No print provider makes the ' + preset.label + ' right now.'), { status: 404 });
    const vres = await pf(`/catalog/blueprints/${bp.id}/print_providers/${chosen.id}/variants.json`);
    const variants = (vres && (vres.variants || vres.data)) || [];
    let picked = variants;
    if (preset.colors) {
      const want = preset.colors.map((c) => c.toLowerCase());
      picked = variants.filter((v) => want.includes(String((v.options || {}).color || '').toLowerCase()));
      if (!picked.length) picked = variants.filter((v) => String((v.options || {}).color || '').toLowerCase().includes(want[0]));
      if (!picked.length) {
        const colors = [...new Set(variants.map((v) => (v.options || {}).color).filter(Boolean))].slice(0, 12).join(', ');
        throw Object.assign(new Error(preset.label + ' doesn’t come in ' + preset.colors.join('/') + ' with this printer. Colors: ' + colors), { status: 422 });
      }
    }
    if (preset.maxVariants) picked = picked.slice(0, preset.maxVariants);
    picked = picked.slice(0, 100);
    return { blueprint: { id: bp.id, title: bp.title }, provider: { id: chosen.id, title: chosen.title }, variants: picked };
  });
}

// The "measuring and placing": fit the design inside the print area, keep its shape,
// sit apparel designs high on the chest, and wrap mugs with a copy on each side.
export function placements(kind, fill, ph, img) {
  const ar = img.width / img.height;
  const fitByWidth = 1;                              // scale 1 = as wide as the print area
  const fitByHeight = (ph.height * ar) / ph.width;   // scale where the design is as tall as the area
  if (kind === 'mug') {
    // wide art = one full-height wraparound; tall or square art = a copy on each side
    if (ar >= 1.4) return [{ x: 0.5, y: 0.5, scale: round(Math.min(1, fitByHeight)), angle: 0 }];
    const s = Math.min(0.46, fitByHeight * fill);
    return [{ x: 0.25, y: 0.5, scale: round(s), angle: 0 }, { x: 0.75, y: 0.5, scale: round(s), angle: 0 }];
  }
  const s = Math.min(fitByWidth, fitByHeight) * fill;
  let y = 0.5;
  if (kind === 'apparel') {
    const hFrac = (s * ph.width / ar) / ph.height;   // how much of the area's height the design uses
    y = Math.min(0.5, 0.05 + hFrac / 2);              // chest placement with a small top margin
  }
  return [{ x: 0.5, y: round(y), scale: round(s), angle: 0 }];
}
function round(n) { return Math.round(n * 10000) / 10000; }

/* ───────── pay links: the customer page for a product in the Pop-Up Store ───────── */
// Your Pop-Up Store address comes from the app (saved on your phone); only *.printify.me links are allowed.
function cleanStore(u) {
  try { const x = new URL(String(u || '').trim()); if (x.protocol === 'https:' && /(^|\.)printify\.me$/i.test(x.hostname)) return x.origin; } catch (e) { /* not a link */ }
  return '';
}
const STORE_URL = cleanStore(process.env.POPUP_STORE_URL);
function slugify(s) { return String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function absolute(href, storeUrl) {
  if (/^https?:\/\//i.test(href)) return href;
  if (href.startsWith('//')) return 'https:' + href;
  return storeUrl + (href.startsWith('/') ? '' : '/') + href;
}
// Pure so it can be tested: Printify's own handle first, then the store page, then the store itself.
export function findPayLink(product, html, storeUrl = STORE_URL) {
  const id = String((product && product.id) || '');
  const handle = String((product && product.external && product.external.handle) || '').trim();
  if (/^https?:\/\//i.test(handle)) return { url: handle, exact: true, from: 'handle' };
  if (handle.startsWith('/')) return { url: storeUrl + handle, exact: true, from: 'handle' };
  const page = String(html || '').replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
  const links = [...new Set((page.match(/(?:https?:\/\/[^"'\s<>()]+|\/[^"'\s<>()]+)/g) || []))];
  const pick = (needle) => needle && links.find((l) => l.includes(needle) && !/\.(?:png|jpe?g|webp|gif|svg|css|js)(?:\?|$)/i.test(l));
  const hit = pick(id) || pick(handle) || pick(slugify(product && product.title));
  if (hit) return { url: absolute(hit, storeUrl), exact: true, from: 'store page' };
  return { url: storeUrl, exact: false, from: 'store' };
}
let storeCache = { at: 0, url: '', html: '' };
async function storeHtml(storeUrl) {
  if (!storeUrl) return '';
  if (storeCache.url === storeUrl && Date.now() - storeCache.at < 60000) return storeCache.html;
  let html = '';
  try {
    const r = await fetchImpl(storeUrl, { headers: { 'User-Agent': UA, Accept: 'text/html' } });
    if (r.ok) html = await r.text();
  } catch (e) { html = ''; }
  storeCache = { at: Date.now(), url: storeUrl, html };
  return html;
}
function resolutionNote(kind, ph, img, place) {
  const printedPx = place[0].scale * ph.width;       // print areas are measured at 300 dpi
  const dpi = Math.round(300 * img.width / printedPx);
  if (dpi < 150) return `Low resolution for the ${kind}: about ${dpi} dpi. A bigger image will print sharper.`;
  return '';
}
function priceFor(cost, profit) {
  const raw = Math.max(cost + profit, Math.round(cost * 1.35));
  return Math.ceil((raw + 1) / 100) * 100 - 1;       // round up to .99
}

/* ───────── AI listing copy ───────── */
function prettyName(fileName) {
  return String(fileName || 'Original design').replace(/\.[a-z0-9]+$/i, '').replace(/^\d+[-_ ]*/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim() || 'Original Design';
}
function fallbackCopy(hint, fileName) {
  const name = (hint || prettyName(fileName)).slice(0, 70);
  return {
    title: name,
    description: `<p>${esc(name)}, an original design from ${esc(BRAND)}.</p><p>Made to be worn, gifted and loved.</p>`,
    tags: [],
    ai: false,
  };
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
async function aiCopy(req, imageUrl, hint, fileName) {
  const token = req.headers['x-vercel-oidc-token'] || process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN;
  if (!token) return fallbackCopy(hint, fileName);
  const prompt = `You write print-on-demand listings for ${BRAND}${VIBE ? `, a brand described as: ${VIBE}` : ''}. Look at this design${hint ? ` (the designer calls it: "${hint}")` : ''}.
Return ONLY JSON: {"title": "...", "description": "...", "tags": ["..."]}
- title: the design's name as shoppers would search it, 3-8 words, no product type (no "shirt", "mug"), Title Case, max 60 characters. If the design has a quote, use the quote.
- description: 2 short paragraphs of simple HTML (<p>) that match the design's mood, SEO friendly, no emoji, no claims about materials or shipping.
- tags: 10 lowercase search tags shoppers really type (e.g. "funny gift", "dog mom"), no hashtags.`;
  try {
    const r = await fetchImpl('https://ai-gateway.vercel.sh/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'x-title': 'Merch Machine' },
      body: JSON.stringify({
        model: String(process.env.AI_MODEL || 'anthropic/claude-haiku-5.5'),
        max_tokens: 700,
        messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: imageUrl } }, { type: 'text', text: prompt }] }],
      }),
    });
    if (!r.ok) throw new Error('AI ' + r.status);
    const j = await r.json();
    const text = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    const m = String(text || '').match(/\{[\s\S]*\}/);
    const o = JSON.parse(m ? m[0] : '{}');
    if (!o.title) throw new Error('no title');
    return {
      title: String(o.title).slice(0, 70),
      description: String(o.description || '').slice(0, 2000),
      tags: Array.isArray(o.tags) ? o.tags.map((t) => String(t).toLowerCase().slice(0, 40)).slice(0, 12) : [],
      ai: true,
    };
  } catch (e) {
    console.warn('ai copy failed', e.message);
    return fallbackCopy(hint, fileName);
  }
}

// Your profit per sale for this product, in cents. The app sends what you chose; otherwise the preset default.
function profitFor(preset, wanted) {
  const n = Math.round(Number(wanted));
  return Number.isFinite(n) && n >= 0 && n <= 10000 ? n : preset.profit;
}
async function createOne(shopId, key, img, copy, wantedProfit) {
  const preset = PRESETS[key];
  if (!preset) throw Object.assign(new Error('Unknown product.'), { status: 400 });
  if (!(shopId > 0)) throw Object.assign(new Error('Pick a store first.'), { status: 400 });
  if (!img.id || !(img.width > 0) || !(img.height > 0)) throw Object.assign(new Error('Upload the design first.'), { status: 400 });
  const profit = profitFor(preset, wantedProfit);
  const r = await resolvePreset(key);
  const variantIds = r.variants.map((v) => v.id);
  const ph = ((r.variants[0].placeholders || []).find((p) => p.position === 'front') || (r.variants[0].placeholders || [])[0]);
  if (!ph) throw Object.assign(new Error('This product has no print area.'), { status: 422 });
  const place = placements(preset.kind, preset.fill, ph, img).map((p) => ({ id: img.id, ...p }));
  const title = (String(copy.title || 'Original Design').trim() + ' ' + preset.suffix).slice(0, 100);
  const tags = [...new Set([...(copy.tags || []), ...preset.tags, ...BRAND_TAGS])].slice(0, 13);
  const description = String(copy.description || '') + `<p>Designed by ${esc(BRAND)}. Printed on demand just for you.</p>`;
  const product = await pf(`/shops/${shopId}/products.json`, {
    method: 'POST',
    body: {
      title, description, tags,
      blueprint_id: r.blueprint.id,
      print_provider_id: r.provider.id,
      variants: variantIds.map((id) => ({ id, price: 2999, is_enabled: true })),
      print_areas: [{ variant_ids: variantIds, placeholders: [{ position: ph.position, images: place }] }],
    },
  });
  // price every size for real profit now that Printify has told us its cost
  let low = Infinity, high = 0;
  const enabled = new Set(variantIds);
  const vs = (product.variants || []).map((v) => {
    if (!enabled.has(v.id)) return { id: v.id, price: v.price, is_enabled: false };
    const price = typeof v.cost === 'number' ? priceFor(v.cost, profit) : v.price;
    low = Math.min(low, price); high = Math.max(high, price);
    return { id: v.id, price, is_enabled: true };
  });
  if (vs.length) await pf(`/shops/${shopId}/products/${product.id}.json`, { method: 'PUT', body: { variants: vs } });
  let published = false, publishNote = '';
  try {
    await pf(`/shops/${shopId}/products/${product.id}/publish.json`, { method: 'POST', body: { title: true, description: true, images: true, variants: true, tags: true, keyFeatures: true, shipping_template: true } });
    published = true;
  } catch (e) { publishNote = 'Saved in Printify. Your Pop-Up Store shows it automatically.'; }
  return {
    id: product.id, title, preset: key, label: preset.label,
    blueprint: r.blueprint.title, provider: r.provider.title, variants: variantIds.length,
    price: low === Infinity ? null : [low, high],
    editUrl: `https://printify.com/app/product-details/${product.id}`,
    published, publishNote, profit,
    warning: resolutionNote(preset.label, ph, img, place),
  };
}

/* ───────── handler ───────── */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); res.status(405).json({ error: 'Use POST.' }); return; }
  if (!adminKey()) { res.status(503).json({ error: 'Set ADMIN_KEY (at least 8 characters) in Vercel → Settings → Environment Variables, then redeploy.' }); return; }
  if (!isAdmin(req)) { res.status(401).json({ error: 'Wrong admin key.' }); return; }
  if (!licenseOk()) { res.status(402).json({ error: 'This copy isn’t activated. Put the license code from your welcome page (it showed right after you paid) in LICENSE_CODE (Vercel → Settings → Environment Variables), then redeploy.', license: false }); return; }
  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const action = String(body.action || '');

  try {
    if (action === 'status') {
      res.status(200).json({ connected: !!process.env.PRINTIFY_TOKEN, brand: BRAND, storeUrl: STORE_URL, presets: Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, p.label])), profits: Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, p.profit])) });
      return;
    }
    if (action === 'shops') {
      const shops = await pf('/shops.json');
      res.status(200).json({ shops: (Array.isArray(shops) ? shops : shops.data || []).map((s) => ({ id: s.id, title: s.title, channel: s.sales_channel })) });
      return;
    }
    if (action === 'resolve') {
      const out = {};
      for (const k of Object.keys(PRESETS)) {
        try {
          const r = await resolvePreset(k);
          const ph = (r.variants[0].placeholders || []).map((p) => `${p.position} ${p.width}x${p.height}`).join(', ');
          out[k] = { blueprint: r.blueprint, provider: r.provider, variants: r.variants.map((v) => v.title), printAreas: ph };
        } catch (e) { out[k] = { error: e.message }; }
      }
      res.status(200).json(out);
      return;
    }
    if (action === 'getProduct') {
      const p = await pf(`/shops/${Number(body.shopId)}/products/${String(body.id).replace(/[^\w]/g, '')}.json`);
      res.status(200).json({ id: p.id, title: p.title, visible: p.visible, images: (p.images || []).slice(0, 6).map((i) => i.src), external: p.external || null,
        placement: (p.print_areas || []).map((a) => (a.placeholders || []).map((ph) => ({ position: ph.position, images: (ph.images || []).map((im) => ({ x: im.x, y: im.y, scale: im.scale })) }))) });
      return;
    }
    // The customer pay link for one product (its page in the Pop-Up Store).
    if (action === 'payLink') {
      const p = await pf(`/shops/${Number(body.shopId)}/products/${String(body.id).replace(/[^\w]/g, '')}.json`);
      const storeUrl = cleanStore(body.storeUrl) || STORE_URL;
      const direct = p.external && p.external.handle && /^(https?:)?\//.test(String(p.external.handle));
      if (!storeUrl && !(direct && /^https?:/i.test(String(p.external.handle)))) {
        res.status(200).json({ url: `https://printify.com/app/product-details/${p.id}`, exact: false, from: 'printify', needStore: true, title: p.title, visible: p.visible !== false });
        return;
      }
      const found = findPayLink(p, direct ? '' : await storeHtml(storeUrl), storeUrl);
      res.status(200).json({ ...found, title: p.title, visible: p.visible !== false });
      return;
    }
    if (action === 'publish') {
      await pf(`/shops/${Number(body.shopId)}/products/${String(body.id).replace(/[^\w]/g, '')}/publish.json`, { method: 'POST', body: { title: true, description: true, images: true, variants: true, tags: true, keyFeatures: true, shipping_template: true } });
      res.status(200).json({ ok: true });
      return;
    }
    if (action === 'listProducts') {
      const out = [];
      for (let page = 1; page <= 10; page++) {
        const r = await pf(`/shops/${Number(body.shopId)}/products.json?limit=50&page=${page}`);
        for (const p of r.data || []) out.push({ id: p.id, title: p.title, blueprint: p.blueprint_id, url: p.external && p.external.handle, image: (p.images || [])[0] && p.images[0].src, visible: p.visible });
        if (!r.next_page_url) break;
      }
      res.status(200).json({ products: out });
      return;
    }
    // Take products off the Pop-Up Store without deleting them (visible:false), or put them back.
    if (action === 'setVisibility') {
      const shopId = Number(body.shopId); const visible = String(body.visible) === 'true';
      const ids = String(body.ids || '').split(',').map((x) => x.replace(/[^\w]/g, '')).filter(Boolean);
      const done = [], failed = [];
      for (const id of ids) {
        try { await pf(`/shops/${shopId}/products/${id}.json`, { method: 'PUT', body: { visible } }); done.push(id); }
        catch (e) { failed.push({ id, error: e.message }); }
      }
      res.status(200).json({ done: done.length, failed });
      return;
    }
    if (action === 'deleteProducts') {
      const shopId = Number(body.shopId);
      const ids = String(body.ids || '').split(',').map((x) => x.replace(/[^\w]/g, '')).filter(Boolean);
      const done = [], failed = [];
      for (const id of ids) {
        try { await pf(`/shops/${shopId}/products/${id}.json`, { method: 'DELETE' }); done.push(id); }
        catch (e) { failed.push({ id, error: e.message }); }
      }
      res.status(200).json({ done: done.length, failed });
      return;
    }
    if (action === 'uploadImage') {
      const url = String(body.url || '');
      const contents = typeof body.contents === 'string' ? body.contents.replace(/^data:[^,]+,/, '') : '';
      if (!contents && !/^https:\/\//.test(url)) { res.status(400).json({ error: 'Need the image or an https link to it.' }); return; }
      const file_name = String(body.fileName || 'design.png').replace(/[^\w.\- ]+/g, '').slice(0, 120) || 'design.png';
      let img;
      try {
        img = await pf('/uploads/images.json', { method: 'POST', body: contents ? { file_name, contents } : { file_name, url } });
      } finally {
        // the big-file copy only waits there for Printify to grab it, so it goes either way
        if (body.deleteAfter && /\.blob\.vercel-storage\.com\//.test(url)) { try { await del(url); } catch (e) { /* tidy-up only */ } }
      }
      res.status(200).json({ image: { id: img.id, width: img.width, height: img.height, preview: img.preview_url } });
      return;
    }
    if (action === 'copy') {
      const hint = String(body.hint || '').trim().slice(0, 120);
      const copy = await aiCopy(req, String(body.imageUrl || ''), hint, body.fileName);
      if (hint) copy.title = hint;
      res.status(200).json({ copy });
      return;
    }
    if (action === 'createProduct') {
      const out = await createOne(Number(body.shopId), String(body.preset || ''), body.image || {}, body.copy || fallbackCopy(body.hint, body.fileName), body.profit);
      res.status(200).json({ product: out });
      return;
    }
    res.status(400).json({ error: 'Unknown action.' });
  } catch (err) {
    console.error('merch machine', err.message, err.details ? JSON.stringify(err.details).slice(0, 500) : '');
    res.status(err.status && err.status < 600 ? err.status : 500).json({ error: err.message || 'Something went wrong.' });
  }
}
