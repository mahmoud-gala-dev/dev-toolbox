#!/usr/bin/env node
/**
 * site-journey-checker — free, open source, zero cost.
 * Crawls a site, walks a journey, and writes one HTML report.
 *
 *   node check.mjs --url https://example.com
 *   node check.mjs --url https://example.com --steps steps.json
 *
 * Modes: (1) automatic crawl + journey, (2) replay a steps file, (3) record.mjs writes that steps file.
 * No paid service, no account, no API key. Everything runs in this process.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

/* ---------- args ---------- */
const argv = process.argv.slice(2);
const arg = (name, def = null) => {
  const i = argv.indexOf('--' + name);
  if (i === -1) return def;
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const URL_ARG = arg('url');
if (!URL_ARG || URL_ARG === true) {
  console.error('usage: node check.mjs --url https://example.com [--steps steps.json] [--max-pages 12] [--max-depth 2] [--out report] [--no-forms] [--external 20]');
  process.exit(2);
}
const OUT = String(arg('out', 'report'));
const MAX_PAGES = Number(arg('max-pages', 12));
const MAX_DEPTH = Number(arg('max-depth', 2));
const MAX_EXTERNAL = Number(arg('external', 20));
const STEPS_FILE = arg('steps', null);
const CHECK_FORMS = arg('no-forms', false) !== true;
const NAV_TIMEOUT = Number(arg('timeout', 30000));
const VIEWPORT = { width: 1280, height: 800 };

const START = new URL(String(URL_ARG));
const ORIGIN = START.origin;
const strip = (u) => { const x = new URL(u); x.hash = ''; return x.href; };
const slug = (u) => {
  const p = new URL(u).pathname.replace(/\/+$/, '') || '/index';
  return (p.replace(/[^\w.-]+/g, '_').replace(/^_+/, '') || 'root').slice(0, 60);
};
const now = () => new Date();
const iso = (d) => d.toISOString().replace(/\.\d+Z$/, 'Z');

/* ---------- report scaffolding ---------- */
const run = {
  started: iso(now()),
  finished: null,
  mode: STEPS_FILE ? 'steps' : 'crawl',
  start: START.href,
  origin: ORIGIN,
  viewport: VIEWPORT,
  pages: [],
  steps: [],
  links: [],
  totals: {},
};

fs.mkdirSync(path.join(OUT, 'shots'), { recursive: true });

function attach(page, bucket) {
  page.on('console', (m) => {
    if (m.type() === 'error') bucket.console.push({ text: m.text().slice(0, 500), at: iso(now()) });
    if (m.type() === 'warning') bucket.warnings.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => bucket.console.push({ text: 'pageerror: ' + String(e.message).slice(0, 500), at: iso(now()) }));
  page.on('requestfailed', (r) => {
    const f = r.failure();
    bucket.failed.push({ url: r.url(), reason: (f && f.errorText) || 'failed', type: r.resourceType() });
  });
  page.on('response', (res) => {
    const s = res.status();
    if (s >= 400) bucket.http.push({ url: res.url(), status: s, type: res.request().resourceType() });
  });
}
const newBucket = () => ({ console: [], warnings: [], failed: [], http: [] });

async function shot(page, name) {
  const file = path.join(OUT, 'shots', name + '.jpg');
  await page.screenshot({ path: file, type: 'jpeg', quality: 62 });
  return 'shots/' + name + '.jpg';
}

async function timings(page) {
  try {
    return await page.evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0];
      const p = performance.getEntriesByType('paint') || [];
      const fcp = p.find((x) => x.name === 'first-contentful-paint');
      return n ? {
        ttfb: Math.round(n.responseStart),
        domContentLoaded: Math.round(n.domContentLoadedEventEnd),
        load: Math.round(n.loadEventEnd || n.duration),
        transferKB: Math.round(((n.transferSize || 0) / 1024) * 10) / 10,
        resources: performance.getEntriesByType('resource').length,
        fcp: fcp ? Math.round(fcp.startTime) : null,
      } : null;
    });
  } catch { return null; }
}

async function title(page) {
  try { return (await page.title()) || ''; } catch { return ''; }
}

/* ---------- crawl mode ---------- */
async function crawl(context) {
  const seen = new Set([strip(START.href)]);
  const queue = [{ url: strip(START.href), depth: 0 }];
  const external = new Set();

  while (queue.length && run.pages.length < MAX_PAGES) {
    const { url, depth } = queue.shift();
    const page = await context.newPage();
    const bucket = newBucket();
    attach(page, bucket);
    const rec = { url, depth, status: null, title: '', ms: null, timings: null, shot: null, ...bucket };

    try {
      const res = await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT });
      rec.status = res ? res.status() : null;
      await page.waitForTimeout(350);
      rec.title = await title(page);
      rec.timings = await timings(page);
      rec.ms = rec.timings ? rec.timings.load : null;
      rec.shot = await shot(page, `${String(run.pages.length + 1).padStart(2, '0')}-${slug(url)}`);

      if (depth < MAX_DEPTH) {
        const links = await page.$$eval('a[href]', (as) => as.map((a) => a.href)).catch(() => []);
        for (const href of links) {
          let u;
          try { u = new URL(href); } catch { continue; }
          if (!/^https?:$/.test(u.protocol)) continue;
          if (u.origin === ORIGIN) {
            const clean = strip(u.href);
            if (!seen.has(clean) && seen.size < MAX_PAGES * 3) { seen.add(clean); queue.push({ url: clean, depth: depth + 1 }); }
          } else if (external.size < 200) external.add(u.origin + u.pathname);
        }
      }
    } catch (e) {
      rec.error = String(e.message || e).slice(0, 300);
    }
    run.pages.push(rec);
    await page.close();
  }

  // broken-link check on a sample of links found on the start page
  const page = await context.newPage();
  try {
    await page.goto(strip(START.href), { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
    const all = await page.$$eval('a[href]', (as) => as.map((a) => a.href)).catch(() => []);
    const uniq = [...new Set(all)].filter((h) => /^https?:/.test(h)).slice(0, MAX_EXTERNAL + 40);
    for (const href of uniq) {
      let status = null, err = null;
      try {
        const r = await context.request.head(href, { timeout: 15000, maxRedirects: 5 });
        status = r.status();
        if (status === 405 || status === 501) {
          const g = await context.request.get(href, { timeout: 15000, maxRedirects: 5 });
          status = g.status();
        }
      } catch (e) { err = String(e.message || e).slice(0, 160); }
      run.links.push({ url: href, status, error: err, internal: href.startsWith(ORIGIN) });
    }
  } catch { /* ignore */ }
  await page.close();

  // automatic journey: click the primary navigation links, one by one
  const jp = await context.newPage();
  const jb = newBucket();
  attach(jp, jb);
  try {
    await jp.goto(strip(START.href), { waitUntil: 'load', timeout: NAV_TIMEOUT });
    const navLinks = await jp.$$eval('header a[href], nav a[href], .sitebar a[href], .snav a[href]',
      (as) => as.map((a, i) => ({ i, href: a.href, text: (a.textContent || '').trim().slice(0, 60), visible: a.offsetParent !== null })))
      .catch(() => []);
    const pickedHrefs = [];
    const picks = [];
    for (const l of navLinks) {
      if (!l.visible || !l.href.startsWith(ORIGIN)) continue;
      if (pickedHrefs.includes(l.href)) continue;
      pickedHrefs.push(l.href);
      picks.push(l);
      if (picks.length >= 5) break;
    }
    const NAV_SEL = 'header a[href], nav a[href], .sitebar a[href], .snav a[href]';
    for (const [i, link] of picks.entries()) {
      const bucket = newBucket();
      const step = { n: i + 1, kind: 'nav-click', label: link.text || link.href, url: link.href, ...bucket };
      try {
        await jp.locator(NAV_SEL).nth(link.i).click({ timeout: 10000 });
        await jp.waitForLoadState('load', { timeout: NAV_TIMEOUT }).catch(() => {});
        await jp.waitForTimeout(350);
        step.landed = jp.url();
        step.title = await title(jp);
        step.timings = await timings(jp);
        const hash = (() => { try { return new URL(link.href).hash; } catch { return ''; } })();
        if (hash) {
          step.ok = await jp.evaluate((h) => !!document.querySelector(h), hash).catch(() => false);
          step.kind = 'in-page jump';
        } else {
          step.ok = step.landed !== strip(START.href) || step.title !== '';
        }
        step.shot = await shot(jp, `step-${String(step.n).padStart(2, '0')}-nav`);
        await jp.goto(strip(START.href), { waitUntil: 'load', timeout: NAV_TIMEOUT });
      } catch (e) {
        step.ok = false;
        step.error = String(e.message || e).slice(0, 240);
        step.shot = await shot(jp, `step-${String(step.n).padStart(2, '0')}-nav`).catch(() => null);
      }
      run.steps.push(step);
    }

    // harmless forms only: GET, same origin, no password/file/email/tel fields
    if (CHECK_FORMS) {
      const forms = await jp.$$eval('form', (fs) => fs.map((f, i) => ({
        i,
        method: (f.getAttribute('method') || 'get').toLowerCase(),
        action: f.getAttribute('action') || '',
        inputs: [...f.querySelectorAll('input,textarea')].map((x) => ({ type: (x.type || '').toLowerCase(), name: x.name || '' })),
      }))).catch(() => []);
      const safe = forms.filter((f) => f.method === 'get'
        && !f.inputs.some((x) => ['password', 'file', 'email', 'tel', 'hidden'].includes(x.type))
        && f.inputs.filter((x) => ['text', 'search', 'url', 'number'].includes(x.type)).length === 1);
      for (const f of safe.slice(0, 2)) {
        const bucket = newBucket();
        const step = { n: run.steps.length + 1, kind: 'form-submit', label: 'نموذج بحث/فلتر آمن (GET)', url: jp.url(), ...bucket };
        try {
          const form = jp.locator('form').nth(f.i);
          const field = form.locator('input[type="text"], input[type="search"], input[type="url"], input[type="number"]').first();
          await field.fill('test', { timeout: 8000 });
          await Promise.all([
            jp.waitForLoadState('load', { timeout: NAV_TIMEOUT }).catch(() => {}),
            field.press('Enter').catch(async () => { await form.evaluate((el) => el.submit()); }),
          ]);
          await jp.waitForTimeout(400);
          step.landed = jp.url();
          step.ok = true;
          step.timings = await timings(jp);
          step.shot = await shot(jp, `step-${String(step.n).padStart(2, '0')}-form`);
          await jp.goto(strip(START.href), { waitUntil: 'load', timeout: NAV_TIMEOUT });
        } catch (e) {
          step.ok = false;
          step.error = String(e.message || e).slice(0, 240);
        }
        run.steps.push(step);
      }
    }
  } catch (e) {
    run.steps.push({ n: 1, kind: 'journey', ok: false, error: String(e.message || e).slice(0, 240), ...jb });
  }
  await jp.close();
}

/* ---------- steps mode ---------- */
async function replay(context) {
  const plan = JSON.parse(fs.readFileSync(String(STEPS_FILE), 'utf8'));
  const start = plan.start ? new URL(plan.start, START.href).href : START.href;
  run.planName = plan.name || 'رحلة من ملف خطوات';
  const page = await context.newPage();
  const first = newBucket();
  attach(page, first);
  await page.goto(start, { waitUntil: 'load', timeout: NAV_TIMEOUT }).catch(() => {});
  await page.waitForTimeout(300);
  run.pages.push({
    url: start, depth: 0, status: 200, title: await title(page), timings: await timings(page),
    ms: null, shot: await shot(page, '00-start'), ...first,
  });

  for (const [i, s] of (plan.steps || []).entries()) {
    const bucket = newBucket();
    const step = { n: i + 1, kind: s.action, label: s.label || s.action, ...bucket };
    try {
      if (s.action === 'goto') {
        const u = new URL(s.url, start).href;
        await page.goto(u, { waitUntil: 'load', timeout: NAV_TIMEOUT });
      } else if (s.action === 'click') {
        await page.locator(s.selector).first().click({ timeout: 12000 });
        await page.waitForLoadState('load', { timeout: NAV_TIMEOUT }).catch(() => {});
      } else if (s.action === 'fill') {
        await page.locator(s.selector).first().fill(String(s.value ?? ''), { timeout: 12000 });
      } else if (s.action === 'press') {
        await page.locator(s.selector).first().press(s.key || 'Enter', { timeout: 12000 });
        await page.waitForLoadState('load', { timeout: NAV_TIMEOUT }).catch(() => {});
      } else if (s.action === 'expect') {
        await page.locator(s.selector).first().waitFor({ state: 'visible', timeout: Number(s.timeout || 12000) });
      } else if (s.action === 'wait') {
        await page.waitForTimeout(Number(s.ms || 500));
      } else if (s.action === 'screenshot') {
        /* just a shot */
      } else {
        throw new Error('unknown action: ' + s.action);
      }
      await page.waitForTimeout(250);
      step.url = page.url();
      step.title = await title(page);
      step.timings = await timings(page);
      step.ok = true;
      step.shot = await shot(page, `step-${String(step.n).padStart(2, '0')}-${String(s.action)}`);
    } catch (e) {
      step.ok = false;
      step.url = page.url();
      step.error = String(e.message || e).slice(0, 260);
      step.shot = await shot(page, `step-${String(step.n).padStart(2, '0')}-${String(s.action)}`).catch(() => null);
      if (s.required !== false) break;
    }
    run.steps.push(step);
  }
  await page.close();
}

/* ---------- html report ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kb = (n) => (n == null ? '—' : n + ' ms');

function totals() {
  const consoleErrors = run.pages.reduce((n, p) => n + p.console.length, 0) + run.steps.reduce((n, s) => n + (s.console || []).length, 0);
  const failedReq = run.pages.reduce((n, p) => n + p.failed.length, 0) + run.steps.reduce((n, s) => n + (s.failed || []).length, 0);
  const httpErr = run.pages.reduce((n, p) => n + p.http.length, 0) + run.steps.reduce((n, s) => n + (s.http || []).length, 0);
  const broken = run.links.filter((l) => l.error || (l.status && l.status >= 400));
  const stepsOk = run.steps.filter((s) => s.ok).length;
  const loads = run.pages.map((p) => p.ms).filter((x) => typeof x === 'number');
  return {
    pages: run.pages.length,
    steps: run.steps.length,
    stepsOk,
    consoleErrors,
    failedReq,
    httpErr,
    brokenLinks: broken.length,
    linksChecked: run.links.length,
    avgLoad: loads.length ? Math.round(loads.reduce((a, b) => a + b, 0) / loads.length) : null,
    slowest: loads.length ? Math.max(...loads) : null,
  };
}

function pageCard(p) {
  const issues = p.console.length + p.failed.length + p.http.length;
  return `<article class="card ${issues ? 'bad' : 'good'}">
    <a class="thumb" href="${esc(p.shot || '#')}" target="_blank" rel="noopener">${p.shot ? `<img src="${esc(p.shot)}" alt="">` : '<span>مفيش لقطة</span>'}</a>
    <div class="meta">
      <h3>${esc(p.title || p.url)}</h3>
      <p class="u">${esc(p.url)}</p>
      <p class="facts">
        <span class="pill ${p.status && p.status < 400 ? 'ok' : 'no'}">HTTP ${esc(p.status ?? '—')}</span>
        <span class="pill">تحميل ${kb(p.ms)}</span>
        ${p.timings ? `<span class="pill">TTFB ${esc(p.timings.ttfb)}ms</span><span class="pill">${esc(p.timings.transferKB)} KB</span><span class="pill">${esc(p.timings.resources)} ملف</span>` : ''}
        ${issues ? `<span class="pill no">${issues} مشكلة</span>` : '<span class="pill ok">نضيفة</span>'}
      </p>
      ${p.error ? `<p class="err">${esc(p.error)}</p>` : ''}
      ${p.console.length ? `<details><summary>أخطاء الكونسول (${p.console.length})</summary><ul>${p.console.map((c) => `<li>${esc(c.text)}</li>`).join('')}</ul></details>` : ''}
      ${p.http.length ? `<details><summary>ردود HTTP بأخطاء (${p.http.length})</summary><ul>${p.http.map((c) => `<li>${esc(c.status)} — ${esc(c.url)}</li>`).join('')}</ul></details>` : ''}
      ${p.failed.length ? `<details><summary>طلبات فشلت (${p.failed.length})</summary><ul>${p.failed.map((c) => `<li>${esc(c.reason)} — ${esc(c.url)}</li>`).join('')}</ul></details>` : ''}
    </div>
  </article>`;
}

function stepCard(s) {
  const issues = (s.console || []).length + (s.failed || []).length + (s.http || []).length;
  return `<article class="step ${s.ok === false ? 'bad' : 'good'}">
    <div class="n">${esc(s.n)}</div>
    <div class="body">
      <h4>${esc(s.label)}</h4>
      <p class="u">${esc(s.kind)}${s.landed ? ' → ' + esc(s.landed) : s.url ? ' → ' + esc(s.url) : ''}</p>
      <p class="facts">
        <span class="pill ${s.ok === false ? 'no' : 'ok'}">${s.ok === false ? 'فشل' : 'تمام'}</span>
        ${s.timings ? `<span class="pill">${kb(s.timings.load)}</span>` : ''}
        ${issues ? `<span class="pill no">${issues} مشكلة</span>` : ''}
      </p>
      ${s.error ? `<p class="err">${esc(s.error)}</p>` : ''}
      ${(s.console || []).length ? `<details><summary>كونسول</summary><ul>${s.console.map((c) => `<li>${esc(c.text)}</li>`).join('')}</ul></details>` : ''}
      ${(s.http || []).length ? `<details><summary>HTTP</summary><ul>${s.http.map((c) => `<li>${esc(c.status)} — ${esc(c.url)}</li>`).join('')}</ul></details>` : ''}
    </div>
    ${s.shot ? `<a class="thumb sm" href="${esc(s.shot)}" target="_blank" rel="noopener"><img src="${esc(s.shot)}" alt=""></a>` : ''}
  </article>`;
}

function html() {
  const t = run.totals;
  const modeLabel = run.mode === 'steps' ? `ملف خطوات${run.planName ? ' — ' + run.planName : ''}` : 'زحف تلقائي + رحلة مستخدم';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>تقرير فحص الموقع — ${esc(run.origin)}</title>
<style>
:root{--bg:#0a0f18;--card:#111a28;--line:#22314a;--txt:#e9eff8;--muted:#96a3bd;--dim:#6d7b96;--ok:#34e3bd;--bad:#ff8fa8;--acc:#7c8cff}
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(900px 500px at 90% -10%,#16233a,transparent 60%),var(--bg);color:var(--txt);
font-family:"Alexandria",system-ui,"Segoe UI",Tahoma,sans-serif;line-height:1.75}
.wrap{max-width:1080px;margin:0 auto;padding:26px 18px 60px}
header.top{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:baseline;justify-content:space-between;
padding:18px 20px;border:1px solid rgba(255,255,255,.09);border-radius:18px;
background:linear-gradient(160deg,#101a2c,#0b1421)}
h1{font-size:clamp(20px,2.6vw,28px);margin:0}
.sub{color:var(--muted);font-size:13px;margin:4px 0 0;word-break:break-all}
.mode{font-size:12.5px;color:var(--ok);border:1px solid rgba(52,227,189,.35);border-radius:999px;padding:4px 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:18px 0}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.kpi b{display:block;font-size:22px;font-variant-numeric:tabular-nums}
.kpi span{color:var(--muted);font-size:12.5px}
.kpi.bad b{color:var(--bad)} .kpi.good b{color:var(--ok)}
h2{font-size:17px;margin:28px 0 12px;padding-bottom:8px;border-bottom:1px solid var(--line)}
.card{display:grid;grid-template-columns:260px 1fr;gap:14px;background:var(--card);border:1px solid var(--line);
border-radius:16px;padding:12px;margin-bottom:12px}
.card.bad{border-color:rgba(255,143,168,.45)}
.thumb{display:block;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:#0a0f18}
.thumb img{display:block;width:100%;height:auto}
.thumb.sm{width:220px;align-self:start}
.card h3{margin:0 0 4px;font-size:15px}
.u{color:var(--dim);font-size:11.5px;margin:0 0 8px;word-break:break-all;font-family:"JetBrains Mono",ui-monospace,monospace}
.facts{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}
.pill{font-size:11.5px;border:1px solid var(--line);border-radius:999px;padding:2px 9px;color:var(--muted);font-variant-numeric:tabular-nums}
.pill.ok{color:var(--ok);border-color:rgba(52,227,189,.35)}
.pill.no{color:var(--bad);border-color:rgba(255,143,168,.4)}
.err{color:var(--bad);font-size:12px;margin:6px 0}
details{margin-top:6px;font-size:12px;color:var(--muted)}
summary{cursor:pointer;color:var(--acc)}
details ul{margin:6px 0 0;padding-inline-start:18px}
details li{margin-bottom:4px;word-break:break-all;font-family:"JetBrains Mono",ui-monospace,monospace;font-size:11px}
.step{display:grid;grid-template-columns:34px 1fr 220px;gap:12px;align-items:start;background:var(--card);
border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px}
.step.bad{border-color:rgba(255,143,168,.45)}
.step .n{width:28px;height:28px;border-radius:9px;display:grid;place-items:center;background:rgba(124,140,255,.18);
color:#cfd8ff;font-size:13px;font-variant-numeric:tabular-nums}
.step h4{margin:0 0 2px;font-size:14px}
table{width:100%;border-collapse:collapse;font-size:12.5px;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:start;word-break:break-all}
th{color:var(--muted);font-weight:600;font-size:12px}
tr:last-child td{border-bottom:0}
td.num{font-variant-numeric:tabular-nums;white-space:nowrap}
footer{margin-top:34px;color:var(--dim);font-size:11.5px;border-top:1px solid var(--line);padding-top:14px}
@media(max-width:760px){
 .card{grid-template-columns:1fr}.thumb.sm{width:100%}
 .step{grid-template-columns:30px 1fr}.step .thumb.sm{grid-column:1/-1}
}
</style></head><body><div class="wrap">
<header class="top">
  <div>
    <h1>تقرير فحص الموقع ورحلة المستخدم</h1>
    <p class="sub">${esc(run.start)}</p>
  </div>
  <div style="text-align:end">
    <span class="mode">${esc(modeLabel)}</span>
    <p class="sub">بدأ ${esc(run.started)} · خلص ${esc(run.finished || '')}</p>
  </div>
</header>

<div class="grid">
  <div class="kpi"><b>${t.pages}</b><span>صفحة اتفحصت</span></div>
  <div class="kpi ${t.stepsOk === t.steps ? 'good' : 'bad'}"><b>${t.stepsOk}/${t.steps}</b><span>خطوة في الرحلة نجحت</span></div>
  <div class="kpi ${t.consoleErrors ? 'bad' : 'good'}"><b>${t.consoleErrors}</b><span>خطأ كونسول</span></div>
  <div class="kpi ${t.httpErr + t.failedReq ? 'bad' : 'good'}"><b>${t.httpErr + t.failedReq}</b><span>طلب فشل أو رد خطأ</span></div>
  <div class="kpi ${t.brokenLinks ? 'bad' : 'good'}"><b>${t.brokenLinks}/${t.linksChecked}</b><span>لينك مكسور من اللي اتفحص</span></div>
  <div class="kpi"><b>${t.avgLoad ?? '—'}</b><span>متوسط زمن التحميل (ms)</span></div>
  <div class="kpi"><b>${t.slowest ?? '—'}</b><span>أبطأ صفحة (ms)</span></div>
</div>

<h2>الرحلة خطوة بخطوة</h2>
${run.steps.length ? run.steps.map(stepCard).join('') : '<p class="sub">مفيش خطوات في التقرير ده.</p>'}

<h2>الصفحات</h2>
${run.pages.map(pageCard).join('')}

<h2>الروابط</h2>
<table><thead><tr><th>الرابط</th><th>الحالة</th><th>النوع</th></tr></thead><tbody>
${run.links.map((l) => `<tr><td>${esc(l.url)}</td><td class="num">${l.error ? 'خطأ' : esc(l.status ?? '—')}</td><td>${l.internal ? 'داخلي' : 'خارجي'}</td></tr>`).join('')}
</tbody></table>

<footer>
اتعمل بـ Playwright — مفتوح المصدر ومجاني. السكربت بيلف على الموقع، بيمشي رحلة، وبيسجل الأخطاء واللقطات والأزمنة.
بيشتغل محليًا أو على GitHub Actions بالدقايق المجانية. مفيش أي خدمة مدفوعة.
</footer>
</div></body></html>`;
}

/* ---------- main ---------- */
(async () => {
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: VIEWPORT, locale: 'ar-EG', deviceScaleFactor: 1 });
  try {
    if (STEPS_FILE) await replay(context);
    else await crawl(context);
  } finally {
    await browser.close();
  }
  run.finished = iso(now());
  run.totals = totals();
  fs.writeFileSync(path.join(OUT, 'data.json'), JSON.stringify(run, null, 2));
  fs.writeFileSync(path.join(OUT, 'index.html'), html());
  const t = run.totals;
  console.log(`report: ${path.join(OUT, 'index.html')}`);
  console.log(`pages=${t.pages} steps=${t.stepsOk}/${t.steps} consoleErrors=${t.consoleErrors} failedRequests=${t.httpErr + t.failedReq} brokenLinks=${t.brokenLinks}/${t.linksChecked} avgLoad=${t.avgLoad}ms`);
  process.exit(0);
})();
