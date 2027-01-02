// App Check is off on localhost, so this serves the same files under the public address.
// Everything outside the page is faked: nothing here reaches Google or the live database.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { recaptchaSiteKey } from '../../public/firebase-config.js';

const SITE = 'https://rachit-p.github.io/mafia/';
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', webmanifest: 'application/manifest+json' };
const FAKE = `window.grecaptcha = { enterprise: {
  ready: (f) => f(),
  render: (el, o) => { window.usedKey = o.sitekey; window.solved = o.callback; return 0; },
  execute: async () => { window.solved(); return 'a-recaptcha-token'; },
} };`;

test('the public site proves itself with the reCAPTCHA key', async ({ page }) => {
  const blocked = [];
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) blocked.push(m.text()); });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(SITE)) {
      const name = new URL(url).pathname.slice('/mafia/'.length) || 'index.html';
      try {
        return route.fulfill({ contentType: TYPES[name.split('.').pop()] || 'application/octet-stream', body: readFileSync(new URL(`../../public/${name}`, import.meta.url)) });
      } catch { return route.fulfill({ status: 404, body: '' }); }
    }
    if (url.startsWith('https://www.google.com/recaptcha/enterprise.js')) return route.fulfill({ contentType: 'text/javascript', body: FAKE });
    return route.abort();
  });
  await page.routeWebSocket(/.*/, () => {});
  const exchange = page.waitForRequest(/:exchangeRecaptchaEnterpriseToken/);
  await page.goto(SITE);
  expect((await exchange).postDataJSON()).toEqual({ recaptcha_enterprise_token: 'a-recaptcha-token' });
  expect(await page.evaluate(() => window.usedKey)).toBe(recaptchaSiteKey);
  expect(blocked).toEqual([]);
});
