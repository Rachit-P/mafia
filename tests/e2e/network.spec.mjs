// What a real network does that the emulator doesn't: drop, start slowly, and leave dead connections behind.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test.beforeAll(async () => {
  const rules = readFileSync(new URL('../../database.rules.json', import.meta.url), 'utf8');
  await fetch('http://127.0.0.1:9000/.settings/rules.json?ns=demo-mafia-default-rtdb', { method: 'PUT', headers: { authorization: 'Bearer owner' }, body: rules });
});
// A page whose database connection the test controls.
async function open(browser, path = '/', slow = 0) {
  const page = await (await browser.newContext()).newPage();
  const net = { delay: slow, down: false, refuse: false, links: [] };
  await page.routeWebSocket(/:9000\//, (ws) => {
    if (net.down) return ws.close({ code: 3000 });
    const server = ws.connectToServer(), link = { ws, server, dead: false }, slow = net.delay;
    net.links.push(link);
    ws.onMessage((m) => {
      if (link.dead) return;
      const ask = net.refuse && m[0] === '{' && JSON.parse(m).d;
      if (ask && ['q', 'g', 'p', 'm', 'o'].includes(ask.a)) return ws.send(JSON.stringify({ t: 'd', d: { r: ask.r, b: { s: 'permission_denied', d: 'Permission denied' } } }));
      server.send(m);
    });
    server.onMessage((m) => { if (link.dead) return; if (slow) setTimeout(() => !link.dead && ws.send(m), slow); else ws.send(m); });
    ws.onClose(() => { if (!link.dead) server.close(); }); server.onClose(() => { if (!link.dead) ws.close({ code: 3000 }); });
  });
  await page.route(/:9000\/\.lp/, (r) => (net.down ? r.abort() : r.continue()));
  if (slow) await page.route(/:9099\/.*signUp/, async (r) => { await new Promise((ok) => setTimeout(ok, slow)); await r.continue(); });
  page.on('dialog', (d) => d.accept());
  // The phone loses signal. The server doesn't know yet: it still has the old connection open.
  net.drop = () => { const l = net.links.at(-1); l.dead = true; l.ws.close({ code: 3000 }); return l; };
  await page.goto(path);
  return { page, net };
}
async function table(browser, bots) {
  const host = await open(browser);
  await host.page.getByLabel('Your name').fill('Nan');
  await host.page.getByRole('button', { name: 'Open a new table' }).click();
  const code = await host.page.locator('.roomcode').textContent();
  await expect(host.page.locator('#room-pin')).toHaveText(/^[0-9]{6}$/);
  const guest = await open(browser, `/?room=${code}`);
  await guest.page.getByLabel('Your name').fill('Ann'); await guest.page.getByLabel('PIN').fill(await host.page.locator('#room-pin').textContent());
  await guest.page.getByRole('button', { name: 'Join the table' }).click();
  await host.page.getByRole('button', { name: 'Let in' }).click();
  await expect(guest.page.getByText('At the table')).toBeVisible();
  if (bots) await host.page.getByRole('button', { name: 'Fill to 8' }).click();
  return { host, guest, code };
}
const secs = async (page) => { const [m, s] = (await page.locator('#clock').textContent()).split(':').map(Number); return m * 60 + s; };

test('a dead connection that the server notices late does not mark the host as away', async ({ browser }) => {
  const { host, guest, code } = await table(browser);
  const old = host.net.drop();
  await expect.poll(() => host.net.links.length, { timeout: 15000 }).toBe(2);
  await host.page.waitForTimeout(1500);
  old.server.close();                                                   // only now does the server give up on it
  await guest.page.waitForTimeout(1500);
  const seen = await (await fetch(`http://127.0.0.1:9000/rooms/${code}/presence.json?ns=demo-mafia-default-rtdb`, { headers: { authorization: 'Bearer owner' } })).json();
  expect(Object.values(seen)).toEqual([true, true]);
  await expect(guest.page.locator('#banner')).toBeHidden({ timeout: 1000 });
});
test('closing a second tab does not mark you as away', async ({ browser }) => {
  const { guest, code } = await table(browser);
  const second = await guest.page.context().newPage();
  await second.goto(`/?room=${code}`);
  await expect(second.getByText('At the table')).toBeVisible();
  await second.waitForTimeout(1000); await second.close(); await guest.page.waitForTimeout(2000);
  const seen = await (await fetch(`http://127.0.0.1:9000/rooms/${code}/presence.json?ns=demo-mafia-default-rtdb`, { headers: { authorization: 'Bearer owner' } })).json();
  expect(Object.values(seen)).toEqual([true, true]);
});
test('the game also waits when the signal dies before the host\u2019s phone notices', async ({ browser }) => {
  const { host, guest } = await table(browser, true);
  await host.page.getByRole('button', { name: 'Deal the cards' }).click();
  await expect(guest.page.locator('#card')).toBeVisible();
  const before = await secs(host.page), link = host.net.links.at(-1);
  link.dead = true;                                                     // nothing gets through, nobody is told
  await host.page.getByRole('button', { name: 'seen my card' }).click();
  await host.page.waitForTimeout(13000);
  await expect.soft(host.page.locator('#banner')).toContainText('offline', { timeout: 1000 });
  link.ws.close({ code: 3000 }); link.server.close();
  await expect.soft(host.page.locator('#banner')).toBeHidden({ timeout: 30000 });
  await guest.page.waitForTimeout(1200);
  expect(before - await secs(guest.page)).toBeLessThanOrEqual(10);
});
test('a slow start on mobile data still brings you back to your seat', async ({ browser }) => {
  const { guest } = await table(browser);
  guest.net.delay = 4500;
  await guest.page.reload();
  await guest.page.waitForTimeout(3500);
  await expect(guest.page.getByLabel('Your name')).toHaveCount(0);       // not thrown out to the front page
  await expect(guest.page.getByText('At the table')).toBeVisible({ timeout: 40000 });
});
test('opening the page with no signal says so, then recovers by itself', async ({ browser }) => {
  const { guest } = await table(browser);
  guest.net.down = true;
  await guest.page.reload();
  await expect(guest.page.getByText('Connecting')).toBeVisible({ timeout: 12000 });
  guest.net.down = false;
  await expect(guest.page.getByText('At the table')).toBeVisible({ timeout: 40000 });
});
test('a tap made with no signal is not shown as accepted, and still counts later', async ({ browser }) => {
  const { host, guest } = await table(browser, true);
  await host.page.getByRole('button', { name: 'Deal the cards' }).click();
  await expect(guest.page.locator('#card')).toBeVisible();
  guest.net.down = true; guest.net.drop().server.close();
  await expect(guest.page.locator('#banner')).toContainText('offline', { timeout: 6000 });
  guest.net.down = false;
  await expect(guest.page.locator('#banner')).toBeHidden({ timeout: 40000 });
  await guest.page.getByRole('button', { name: 'seen my card' }).click();
  await expect(guest.page.getByText('Waiting for the others')).toBeVisible();
});
test('the game waits while the host is offline, and says so', async ({ browser }) => {
  const { host, guest } = await table(browser, true);
  await host.page.getByRole('button', { name: 'Deal the cards' }).click();
  await expect(guest.page.locator('#card')).toBeVisible();
  host.net.down = true;
  const before = await secs(host.page);
  host.net.drop().server.close();
  await host.page.waitForTimeout(9000);
  await expect.soft(host.page.locator('#banner')).toContainText('offline', { timeout: 1000 });
  host.net.down = false;
  await expect.soft(guest.page.locator('#banner')).toBeHidden({ timeout: 40000 });
  await guest.page.waitForTimeout(700);
  const waited = before - await secs(guest.page);
  expect(waited).toBeLessThanOrEqual(5);
});
test('a table that reaches 24 hours closes cleanly for its host', async ({ browser }) => {
  const { host, code } = await table(browser, true);
  await host.page.getByRole('button', { name: 'Deal the cards' }).click();
  await expect(host.page.locator('#card')).toBeVisible();
  await fetch(`http://127.0.0.1:9000/rooms/${code}/meta/createdAt.json?ns=demo-mafia-default-rtdb`, { method: 'PUT', headers: { authorization: 'Bearer owner' }, body: String(Date.now() - 24 * 3600e3 + 1000) });
  await expect(host.page.getByText('a day old')).toBeVisible({ timeout: 12000 });
});
// App Check makes the first connection slower, and can turn a whole browser away.
test('an ordinary slow first visit is not called a bad signal', async ({ browser }) => {
  const { page } = await open(browser, '/', 4000);
  for (let i = 0; i < 6; i++) { await expect(page.getByText('Shuffling')).toBeVisible({ timeout: 300 }); await page.waitForTimeout(500); }
  await expect(page.getByLabel('Your name')).toBeVisible();
});
test('being turned away by App Check does not cost you your seat', async ({ browser }) => {
  const { host, guest } = await table(browser);
  for (const { page, net } of [guest, host]) {
    net.refuse = true; net.drop().server.close();                       // mid-game
    await expect(page.getByText('Your place is kept')).toBeVisible({ timeout: 30000 });
    await page.reload();                                                // and again when opening the page
    await expect(page.getByText('Your place is kept')).toBeVisible();
    net.refuse = false;
    await page.reload();
    await expect(page.getByText('At the table')).toBeVisible();
  }
});
test('a tap the database never answers is explained', async ({ browser }) => {
  const { page, net } = await open(browser);
  await page.getByLabel('Your name').fill('Nan');
  await expect.poll(() => net.links.length).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  net.links.at(-1).dead = true;
  await page.getByRole('button', { name: 'Open a new table' }).click();
  await expect(page.getByText('This is taking a while')).toBeVisible({ timeout: 12000 });
});
