#!/usr/bin/env node
/**
 * record.mjs — mode 3: record your real clicks into a steps file.
 *
 *   node record.mjs --url https://example.com
 *
 * A browser opens. Click around like a normal user, type in fields, move between pages.
 * Close the browser when you are done and steps.json is written next to this script.
 * Then replay exactly the same journey with the same report format:
 *
 *   node check.mjs --url https://example.com --steps steps.json
 *
 * Free and local: Playwright only, no account, no cloud.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const arg = (n, d = null) => {
  const i = argv.indexOf('--' + n);
  if (i === -1) return d;
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const URL_ARG = arg('url');
if (!URL_ARG || URL_ARG === true) {
  console.error('usage: node record.mjs --url https://example.com [--out steps.json] [--name "اسم الرحلة"]');
  process.exit(2);
}
const OUT = String(arg('out', 'steps.json'));
const NAME = String(arg('name', 'رحلة مسجلة'));
const DEMO = arg('demo', false) === true;
const HEADLESS = arg('headless', false) === true || DEMO;

const selectorFn = () => {
  window.__recSel = (el) => {
    if (!el || el.nodeType !== 1) return null;
    const txt = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
    const tag = el.tagName.toLowerCase();
    if ((tag === 'a' || tag === 'button' || el.getAttribute('role') === 'button') && txt && txt.length <= 40 && !txt.includes('\n')) {
      return 'text=' + txt.replace(/"/g, '\\"');
    }
    if (el.id) return '#' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id);
    for (const a of ['data-testid', 'data-test', 'name', 'aria-label', 'placeholder']) {
      const v = el.getAttribute && el.getAttribute(a);
      if (v) return tag + '[' + a + '="' + String(v).replace(/"/g, '\\"') + '"]';
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 5) {
      let p = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) p += ':nth-of-type(' + (same.indexOf(cur) + 1) + ')';
      }
      parts.unshift(p);
      cur = parent;
    }
    return parts.join(' > ');
  };
};

(async () => {
  const browser = await chromium.launch({ headless: HEADLESS, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ar-EG' });
  await context.addInitScript(selectorFn);
  const page = await context.newPage();

  const steps = [];
  let currentUrl = null;
  let lastClickAt = 0;

  const push = (s) => {
    const last = steps[steps.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(s)) return;
    steps.push(s);
    process.stdout.write(`  + ${s.action} ${s.selector || s.url || ''}\n`);
  };

  await page.exposeBinding('__record', (_src, payload) => {
    if (!payload) return;
    if (payload.kind === 'click') { lastClickAt = Date.now(); push({ action: 'click', selector: payload.selector, label: payload.label || 'دوس' }); }
    if (payload.kind === 'fill') push({ action: 'fill', selector: payload.selector, value: payload.value, label: payload.label || 'اكتب' });
    if (payload.kind === 'press' && payload.key === 'Enter') push({ action: 'press', selector: payload.selector, key: 'Enter', label: 'Enter' });
  });

  await context.addInitScript(() => {
    const send = (o) => { try { window.__record(o); } catch (e) { /* binding not ready */ } };
    const label = (el) => (el.getAttribute && (el.getAttribute('aria-label') || el.innerText || el.placeholder) || '').toString().trim().slice(0, 40);
    document.addEventListener('click', (e) => {
      const el = e.target.closest('a,button,[role="button"],input[type="submit"],summary');
      if (!el) return;
      const sel = window.__recSel(el);
      if (sel) send({ kind: 'click', selector: sel, label: label(el) });
    }, true);
    document.addEventListener('change', (e) => {
      const el = e.target;
      if (!el || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (/password/i.test(el.type || '')) return;
      const sel = window.__recSel(el);
      if (sel) send({ kind: 'fill', selector: sel, value: String(el.value || '').slice(0, 80), label: label(el) });
    }, true);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const el = e.target;
      const sel = el && window.__recSel(el);
      if (sel) send({ kind: 'press', selector: sel, key: 'Enter' });
    }, true);
  });

  page.on('framenavigated', async (frame) => {
    if (frame !== page.mainFrame()) return;
    const u = frame.url();
    if (!u || u === 'about:blank' || u === currentUrl) return;
    if (!steps.length) { currentUrl = u; return; }  // the start page is the start, not a step
    if (Date.now() - lastClickAt < 1600) { currentUrl = u; return; }  // navigation the click itself caused
    currentUrl = u;
    push({ action: 'goto', url: u, label: 'انتقل لـ ' + u.replace(/^https?:\/\/[^/]+/, '') });
  });

  console.log('recording… افتح الصفحة ودوس زي المستخدم العادي. لما تخلص اقفل المتصفح.');
  await page.goto(String(URL_ARG), { waitUntil: 'load' }).catch(() => {});

  if (DEMO) {
    // headless self-test: click the first two same-origin nav links and record them
    const picks = await page.$$eval('header a[href], nav a[href]', (as) => as
      .filter((a) => a.offsetParent !== null && a.href.startsWith(location.origin))
      .slice(0, 2).map((a) => ({ href: a.href, text: (a.textContent || '').trim() }))).catch(() => []);
    for (const p of picks) {
      const sel = 'text=' + p.text.replace(/"/g, '\\"');
      push({ action: 'click', selector: sel, label: p.text || 'دوس' });
      await page.locator(sel).first().click({ timeout: 10000 }).catch(() => {});
      await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(400);
      await page.goto(String(URL_ARG), { waitUntil: 'load' }).catch(() => {});
    }
    await browser.close();
  } else {
    await new Promise((resolve) => {
      browser.on('disconnected', resolve);
      process.on('SIGINT', () => { browser.close().then(resolve).catch(resolve); });
    });
  }

  const plan = { name: NAME, start: String(URL_ARG), steps };
  fs.writeFileSync(OUT, JSON.stringify(plan, null, 2));
  console.log(`\nكتبت ${steps.length} خطوة في ${OUT}`);
  console.log(`شغّلها بنفس التقرير:  node check.mjs --url ${URL_ARG} --steps ${OUT}`);
})();
