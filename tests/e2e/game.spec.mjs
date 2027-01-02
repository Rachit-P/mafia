// A full game in real browsers: one narrator and five players against the emulators.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const EMU = `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000'}`;
const NS = 'ns=demo-mafia-default-rtdb', OWNER = { Authorization: 'Bearer owner' };
const shot = (page, name) => (process.env.SHOTS ? page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }) : null);

test.beforeAll(async () => {
  const rules = readFileSync(new URL('../../database.rules.json', import.meta.url), 'utf8');
  expect((await fetch(`${EMU}/.settings/rules.json?${NS}`, { method: 'PUT', headers: OWNER, body: rules })).ok).toBe(true);
});

test('deal, night, trial, refresh, and a winner', async ({ browser }) => {
  const problems = [];
  const open = async (label, path = '/') => {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => problems.push(`${label}: ${e.message}`));
    page.on('console', (m) => { if (/Content Security Policy|permission_denied/i.test(m.text())) problems.push(`${label}: ${m.text()}`); });
    page.on('dialog', (d) => d.accept());
    await page.goto(path);
    await expect(page.getByLabel('Your name')).toBeVisible();
    return page;
  };
  const nan = await open('narrator');
  await shot(nan, '1-home');
  await nan.getByLabel('Your name').fill('Nan');
  await nan.getByRole('button', { name: 'Open a new table' }).click();
  await nan.getByRole('button', { name: 'I\u2019m narrating' }).click();
  await expect(nan.getByText('At the table: 0')).toBeVisible();
  const code = await nan.locator('.roomcode').textContent();

  await expect(nan.locator('#room-pin')).toHaveText(/^[0-9]{6}$/);
  const pin = await nan.locator('#room-pin').textContent();

  // a stranger with the link but the wrong PIN gets nowhere
  const stranger = await open('stranger', `/?room=${code}`);
  await stranger.getByLabel('Your name').fill('Zed');
  await stranger.getByLabel('PIN').fill(pin === '0000' ? '1111' : '0000');
  await stranger.getByRole('button', { name: 'Join the table' }).click();
  await expect(stranger.getByText('Check the code and PIN')).toBeVisible();
  await expect(nan.getByText('At the door')).toHaveCount(0);

  const names = ['Ann', 'Ben', 'Cleo', 'Dev', 'Ann'];
  const pages = await Promise.all(names.map((n) => open(n, `/?room=${code}`)));
  for (let i = 0; i < 5; i++) {
    await pages[i].getByLabel('Your name').fill(names[i]);
    await pages[i].getByLabel('PIN').fill(pin);
    await pages[i].getByRole('button', { name: 'Join the table' }).click();
    await expect(pages[i].getByText('Waiting for Nan')).toBeVisible();
    if (i === 2) await shot(nan, '2-lobby');
    await nan.getByRole('button', { name: 'Let in' }).click();
    await expect(pages[i].getByText('At the table')).toBeVisible();
  }
  await expect(nan.getByText('Ann 2')).toBeVisible();          // same name, told apart
  const deal = nan.getByRole('button', { name: 'Deal the cards' });
  await expect(deal).toBeEnabled(); await deal.click();

  // everyone holds their card up; the page reveals it only while held
  const by = {}; const town = [];
  const label = ['Ann', 'Ben', 'Cleo', 'Dev', 'Ann 2'];
  for (let i = 0; i < 5; i++) {
    const card = pages[i].locator('#card');
    await card.hover(); await pages[i].mouse.down();
    const role = (await card.locator('.role').textContent()).toLowerCase();
    if (role === 'mafia') await shot(pages[i], '3-card');
    await pages[i].mouse.up();
    await expect(card.locator('.role')).toHaveCount(0);
    const who = { page: pages[i], name: label[i], seat: (p) => p.locator('button.seat').filter({ has: p.locator(`b:text-matches("^${label[i]}( \\\\(you\\\\))?$")`) }) };
    if (role === 'townsperson') town.push(who); else by[role] = who;
    await pages[i].getByRole('button', { name: 'seen my card' }).click();
  }
  expect(town).toHaveLength(3 - 1 + 0); expect(Object.keys(by).sort()).toEqual(['angel', 'mafia', 'sheriff']);
  const [victim, other] = town;

  // night 1
  await expect(by.mafia.page.getByText('Pick your target.', { exact: true })).toBeVisible();
  await expect(victim.page.getByText('Eyes down')).toBeVisible();
  await expect(victim.page.locator('button.seat')).toHaveCount(0);
  await shot(victim.page, '4-asleep'); await shot(by.mafia.page, '5-mafia'); await shot(nan, '6-narrator');
  await victim.seat(by.mafia.page).click();
  await other.seat(by.angel.page).click();
  await by.mafia.seat(by.sheriff.page).click();
  await expect(by.sheriff.page.getByText(`${by.mafia.name} is mafia.`)).toBeVisible();

  // morning: the dead see every card, the living see none
  await expect(victim.page.getByText('You\u2019re dead')).toBeVisible();
  await expect(victim.page.getByText('Sheriff', { exact: true })).toBeVisible();
  await expect(other.page.locator('.seat', { hasText: 'Murdered' })).toHaveCount(1);
  await expect(other.page.locator('.seats')).not.toContainText(/Mafia|Sheriff|Angel/);
  await shot(other.page, '7-day'); 

  // narrator and a player both reload mid-game
  await nan.reload(); await expect(nan.getByText('Read this out')).toBeVisible();
  await by.sheriff.page.reload(); await expect(by.sheriff.page.getByRole('button', { name: 'name names' })).toBeVisible();

  // a majority ends the argument
  for (const w of [by.mafia, by.angel, by.sheriff]) await w.page.getByRole('button', { name: 'name names' }).click();
  const living = [by.mafia, by.angel, by.sheriff, other];
  for (const w of living) {
    await expect(w.page.getByText('Pick two people')).toBeVisible();
    await by.mafia.seat(w.page).click(); await other.seat(w.page).click();
    if (w === by.angel) await shot(w.page, '8-ballot');
    await w.page.getByRole('button', { name: 'Hand in your ballot' }).click();
  }
  // each defendant speaks once, in whichever order the ballots put them
  await Promise.all([by.mafia, other].map((w) => w.page.getByRole('button', { name: 'I rest my case' }).click({ timeout: 30000 })));
  for (const w of [by.angel, by.sheriff]) {
    await expect(w.page.getByText('Tap the person you want dead')).toBeVisible();
    if (w === by.sheriff) await shot(w.page, '9-vote');
    await by.mafia.seat(w.page).click();
  }
  for (const pg of [...pages, nan]) await expect(pg.getByRole('heading', { name: 'The town wins' })).toBeVisible();
  await shot(nan, '10-over');
  await expect(other.page.getByText('What happened while you slept')).toBeVisible();

  // another round at the same table
  await nan.getByRole('button', { name: 'Back to the lobby' }).click();
  await expect(other.page.getByText('At the table: 5')).toBeVisible();
  await expect(deal).toBeEnabled(); await deal.click();
  await expect(other.page.locator('#card')).toBeVisible();
  await other.page.getByRole('button', { name: 'Leave the table' }).click();
  await expect(nan.getByText(/left town/).first()).toBeAttached();
  await nan.getByRole('button', { name: 'Close the table' }).click();
  await expect(by.angel.page.getByText('You\u2019re no longer at this table.')).toBeVisible();
  expect(problems.filter((x) => !/permission_denied/i.test(x))).toEqual([]);
});

test('host plays with one friend and 14 bots', async ({ browser }) => {
  test.setTimeout(200000);
  const problems = [];
  const open = async (path) => {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.goto(path);
    return page;
  };
  const hal = await open('/');
  await hal.getByLabel('Your name').fill('Hal');
  await hal.getByRole('button', { name: 'Open a new table' }).click();
  const code = await hal.locator('.roomcode').textContent();
  await expect(hal.getByText('At the table: 1')).toBeVisible();
  await hal.getByRole('button', { name: 'Add a bot' }).click();
  await expect(hal.getByText('At the table: 2')).toBeVisible();
  await hal.getByRole('button', { name: 'Fill to 16' }).click();
  await expect(hal.getByText('At the table: 16')).toBeVisible();
  await shot(hal, '11-bots-lobby');

  // a friend arrives at a full table and takes a bot's seat
  await expect(hal.locator('#room-pin')).toHaveText(/^[0-9]{6}$/);
  const pam = await open(`/?room=${code}`);
  await pam.getByLabel('Your name').fill('Pam');
  await pam.getByLabel('PIN').fill(await hal.locator('#room-pin').textContent());
  await pam.getByRole('button', { name: 'Join the table' }).click();
  await hal.getByRole('button', { name: 'Let in' }).click();
  await expect(pam.getByText('At the table: 16')).toBeVisible();
  await hal.getByRole('button', { name: 'Deal the cards' }).click();
  for (const p of [hal, pam]) await p.getByRole('button', { name: 'seen my card' }).click();

  // the host plays like anyone else: no roles on screen
  await expect(hal.getByText('Night 1')).toBeVisible();
  await expect(hal.getByText('Read this out')).toHaveCount(0);
  await expect(hal.getByText('Day 1')).toBeVisible({ timeout: 110000 });
  await expect(pam.getByText('Day 1')).toBeVisible();
  const asker = (await hal.getByText('You\u2019re dead').count()) ? pam : hal;
  await expect(asker.locator('.seats')).not.toContainText(/Mafia|Sheriff|Angel|Townsperson/);
  await asker.locator('button.seat').first().click();
  await asker.getByRole('button', { name: 'Are you mafia?' }).click();
  await expect(asker.locator('#talk')).toContainText('Are you mafia?');
  await asker.locator('button.seat').nth(1).click();
  await shot(asker, '12-question');
  await asker.getByRole('button', { name: 'Would you vote out' }).click();
  await asker.locator('#ask button').first().click();
  for (const p of [hal, pam]) await expect(p.locator('#talk')).toContainText('Would you vote out');
  await expect.poll(() => asker.locator('#talk li').count(), { timeout: 20000 }).toBeGreaterThan(4);
  await shot(asker, '13-talk');
  await hal.reload();
  await expect(hal.getByText('Day 1')).toBeVisible();
  await expect(hal.locator('#talk')).toContainText('Are you mafia?');
  for (const p of [hal, pam]) { const b = p.getByRole('button', { name: 'name names' }); if (await b.count()) await b.click(); }
  await expect(asker.getByText('Pick two people')).toBeVisible();
  expect(problems).toEqual([]);
});

test('the screen follows the host: pauses, double taps and a voided ballot', async ({ browser }) => {
  const problems = [];
  const open = async (path) => {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.goto(path);
    return page;
  };
  const nan = await open('/');
  await nan.getByLabel('Your name').fill('Nan');
  await nan.getByRole('button', { name: 'Open a new table' }).dblclick();      // opens one table, not two
  const code = await nan.locator('.roomcode').textContent();
  await nan.getByRole('button', { name: 'I\u2019m narrating' }).click();
  await nan.getByRole('button', { name: 'Fill to 8' }).click();
  await expect(nan.getByText('At the table: 8')).toBeVisible();
  for (let i = 0; i < 2; i++) { await nan.getByRole('button', { name: 'Remove' }).first().click(); await expect(nan.getByText(`At the table: ${7 - i}`)).toBeVisible(); }
  await expect(nan.locator('#room-pin')).toHaveText(/^[0-9]{6}$/);
  const pin = await nan.locator('#room-pin').textContent();
  const [ann, ben] = [await open(`/?room=${code}`), await open(`/?room=${code}`)];
  for (const [p, n] of [[ann, 'Ann'], [ben, 'Ben']]) {
    await p.getByLabel('Your name').fill(n); await p.getByLabel('PIN').fill(pin);
    await p.getByRole('button', { name: 'Join the table' }).click();
    await nan.getByRole('button', { name: 'Let in' }).click();
    await expect(p.getByText('At the table')).toBeVisible();
  }
  await nan.getByRole('button', { name: 'Deal the cards' }).click();
  const skip = async (name) => { await nan.waitForTimeout(1100); await nan.getByRole('button', { name }).click(); };
  await skip('Start the night');
  await expect(nan.getByText('Awake:')).toBeVisible();
  await skip('Move on now');                                                   // before any bot has chosen: nobody dies
  for (let i = 0; i < 2; i++) await skip('Move on now');
  await expect(ann.getByText('Day 1')).toBeVisible();

  // somebody asks to join mid-game: the host sees it, and they watch
  const cat = await open(`/?room=${code}`);                        // Cat's name has invisible characters in it
  await cat.getByLabel('Your name').fill(' C\u00adat\u3164'); await cat.getByLabel('PIN').fill(pin);
  await cat.getByRole('button', { name: 'Join the table' }).click();
  await nan.getByRole('button', { name: 'Let in' }).click();
  await expect(cat.getByText('dealt in next game')).toBeVisible();

  // paused: a tap is refused out loud, and the button still works afterwards
  await nan.getByRole('button', { name: 'Pause' }).click();
  await expect(ann.getByText('The game is paused.')).toBeVisible();
  await ann.getByRole('button', { name: 'name names' }).click();
  await expect(ann.locator('#toast')).toHaveText('The game is paused.');
  await expect(ann.getByRole('button', { name: 'name names' })).toBeVisible();
  await nan.getByRole('button', { name: 'Resume' }).click();
  await expect(ann.locator('#banner')).toBeHidden();
  await ann.getByRole('button', { name: 'name names' }).click();
  await expect(ann.getByRole('button', { name: 'Keep arguing' })).toBeVisible();

  await nan.waitForTimeout(1100);
  await nan.locator('[data-f=next]').dblclick();                               // one phase, not two
  await expect(ann.getByText('Pick two people')).toBeVisible();

  // Ann names Ben, Ben leaves town, and Ann gets the ballot back
  const seat = (n) => ann.locator('button.seat').filter({ hasText: n });
  await seat('Ben').click(); await ann.locator('button.seat', { hasText: 'Bot' }).first().click();
  await ann.getByRole('button', { name: 'Hand in your ballot' }).click();
  await expect(ann.getByText('Your ballot:')).toBeVisible();
  await ben.getByRole('button', { name: 'Leave the table' }).click();
  await expect(ann.getByText('Pick two people')).toBeVisible();

  // Ben comes back, and gets to watch without seeing any cards
  await ben.getByLabel('Table code').fill(code); await ben.getByLabel('PIN').fill(pin);
  await ben.getByRole('button', { name: 'Join the table' }).click();
  await nan.getByRole('button', { name: 'Let in' }).click();
  await expect(ben.getByText('You left this game')).toBeVisible();
  await expect(ben.locator('#app')).not.toContainText(/Sheriff|Angel|Townsperson/);

  // the host can ban somebody who is only watching, and the PIN they knew stops working
  await nan.getByText('Someone had to leave?').click();
  await nan.locator('#manage li').filter({ hasText: 'Cat' }).getByRole('button', { name: 'Ban' }).click();
  await expect(cat.getByText('no longer at this table')).toBeVisible();
  await expect(nan.locator('#manage')).not.toContainText(`PIN ${pin}`);
  expect(problems).toEqual([]);
});

test('reloading while paused keeps the clock, and a held card survives the game ending', async ({ browser }) => {
  const problems = [];
  const open = async (path) => {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.goto(path);
    return page;
  };
  const nan = await open('/');
  await nan.getByLabel('Your name').fill('Nan');
  await nan.getByRole('button', { name: 'Open a new table' }).click();
  const code = await nan.locator('.roomcode').textContent();
  await nan.getByRole('button', { name: 'I\u2019m narrating' }).click();
  await expect(nan.getByText('At the table: 0')).toBeVisible();
  for (let i = 1; i < 5; i++) { await nan.getByRole('button', { name: 'Add a bot' }).click(); await expect(nan.getByText(`At the table: ${i}`)).toBeVisible(); }
  await expect(nan.locator('#room-pin')).toHaveText(/^[0-9]{6}$/);
  const ann = await open(`/?room=${code}`);
  await ann.getByLabel('Your name').fill('Ann'); await ann.getByLabel('PIN').fill(await nan.locator('#room-pin').textContent());
  await ann.getByRole('button', { name: 'Join the table' }).click();
  await nan.getByRole('button', { name: 'Let in' }).click();
  await nan.getByRole('button', { name: 'Deal the cards' }).click();
  await expect(ann.locator('#card')).toBeVisible();

  await nan.getByRole('button', { name: 'Pause' }).click();
  const clock = async () => { const [m, s] = (await nan.locator('#clock').textContent()).split(':').map(Number); return m * 60 + s; };
  await expect(nan.getByRole('button', { name: 'Resume' })).toBeVisible();
  const before = await clock();
  await nan.waitForTimeout(8000);
  await nan.reload();
  await nan.getByRole('button', { name: 'Resume' }).click();
  await expect(nan.getByRole('button', { name: 'Pause' })).toBeVisible();
  expect(before - await clock()).toBeLessThanOrEqual(2);

  // Ann holds the card up while the game ends and the table goes back to the lobby
  await ann.locator('#card').hover(); await ann.mouse.down();
  await expect(ann.locator('#card .role')).toBeVisible();
  await nan.getByText('Someone had to leave?').click();
  const over = nan.getByRole('button', { name: 'Back to the lobby' });
  for (let i = 0; i < 4 && !(await over.count()); i++) { await nan.locator('#manage li').filter({ hasNotText: 'Ann' }).first().getByRole('button').click(); await nan.waitForTimeout(400); }
  await over.click();
  await expect(nan.getByText('At the table')).toBeVisible();
  await ann.waitForTimeout(500);
  await ann.mouse.up();
  await expect(ann.getByText('At the table')).toBeVisible({ timeout: 5000 });
  expect(problems).toEqual([]);
});

test('the guide opens over the game, follows it, and gets out of the way', async ({ page }) => {
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const guide = page.locator('#guide'), now = page.locator('#guide-now'), step = guide.locator('[aria-current=step] h3');
  await page.goto('/#how-to-play');                                   // the link works by itself
  await expect(guide).toBeVisible(); await shot(page, 'guide-top');
  await guide.getByRole('button', { name: 'Close' }).click();
  await expect(guide).toBeHidden(); await expect(page).toHaveURL(/\/$/);
  await page.getByLabel('Your name').fill('Ann');
  await page.getByRole('button', { name: 'How to play' }).click();
  await guide.getByRole('button', { name: 'Stuck?' }).click();
  await guide.getByText('I can\u2019t get in').click();
  await expect(guide.getByText('The PIN isn\u2019t in the invite link')).toBeInViewport();
  await shot(page, 'guide-stuck');
  await page.goBack();                                                // the phone's back button
  await expect(guide).toBeHidden(); await expect(page.getByLabel('Your name')).toHaveValue('Ann');
  await page.getByRole('button', { name: 'Open a new table' }).click();
  await page.getByRole('button', { name: 'Fill to 8' }).click();
  await page.getByRole('button', { name: 'Deal the cards' }).click();
  await page.getByRole('button', { name: 'How to play' }).click();
  await expect(step).toHaveText('Look at your card'); await expect(step).toBeInViewport();
  await expect(now).toHaveText('It\u2019s your turn.');
  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
  await page.getByRole('button', { name: 'I\u2019ve seen my card' }).click();
  await page.getByRole('button', { name: 'How to play' }).click();
  await expect(step).toHaveText('Night'); await shot(page, 'guide-night');       // the step moves on while it is open
  await expect(page.locator('#guide-clock')).toHaveText(/^0:[0-9]{2}$/);
  await guide.getByRole('button', { name: 'Back to the game' }).click();
  await expect(guide).toBeHidden(); await expect(page.getByText('Night 1')).toBeVisible(); await shot(page, 'guide-closed');
  for (const w of [320, 1280]) {
    await page.setViewportSize({ width: w, height: 640 });
    await page.getByRole('button', { name: 'How to play' }).click();
    expect(await page.evaluate(() => [...document.querySelectorAll('#guide, .guide-head, .guide-head nav, .guide-body, .guide-foot')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className || e.tagName))).toEqual([]);
    await shot(page, `guide-${w}`);
    await guide.getByRole('button', { name: 'Back to the game' }).click();
  }
  expect(problems).toEqual([]);
});

test('the guide reopens cleanly when you change your mind', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'How to play' }).click();
  const open = await page.evaluate(async () => {
    const d = document.getElementById('guide');
    document.getElementById('guide-close').click();
    while (d.open) await new Promise((r) => setTimeout(r));
    document.querySelector('[data-f=help]').click();          // straight away
    await new Promise((r) => setTimeout(r, 600));
    return d.open;
  });
  expect(open).toBe(true);
  await page.evaluate(() => { const b = document.getElementById('guide-close'); b.click(); b.click(); });   // a double tap must not leave the site
  await expect(page.locator('#guide')).toBeHidden(); await expect(page).toHaveURL(/5173\/$/);
});
test('being removed while reading the guide says so, and forgets the old invite link', async ({ browser }) => {
  const open = async (path) => { const page = await (await browser.newContext()).newPage(); page.on('dialog', (d) => d.accept()); await page.goto(path); return page; };
  const nan = await open('/');
  await nan.getByLabel('Your name').fill('Nan');
  await nan.getByRole('button', { name: 'Open a new table' }).click();
  const code = await nan.locator('.roomcode').textContent();
  await expect(nan.locator('#room-pin')).toHaveText(/^[0-9]{6}$/);
  const ann = await open(`/?room=${code}`);
  await ann.getByLabel('Your name').fill('Ann'); await ann.getByLabel('PIN').fill(await nan.locator('#room-pin').textContent());
  await ann.getByRole('button', { name: 'Join the table' }).click();
  await nan.getByRole('button', { name: 'Let in' }).click();
  await expect(ann.getByText('At the table')).toBeVisible();
  await ann.getByRole('button', { name: 'How to play' }).click();
  await nan.getByRole('button', { name: 'Remove' }).click();
  await expect.soft(ann.locator('#guide-now')).toHaveText('You\u2019re no longer at this table.', { timeout: 4000 });
  await ann.locator('#guide-close').click();
  await expect(ann.locator('#guide')).toBeHidden();
  await ann.getByRole('button', { name: 'Back to the start' }).click();
  await expect.soft(ann).toHaveURL(/5173\/$/);
  await expect.soft(ann.getByLabel('Table code')).toHaveValue('');
  expect(await ann.evaluate(() => history.state)).toBe(null);      // back on the first entry, not one on top of it
});
test('refuses to run inside another page', async ({ page }) => {
  await page.goto('/manifest.json');
  await page.evaluate(() => { const f = document.createElement('iframe'); f.src = '/'; document.body.append(f); });
  await expect(page.frameLocator('iframe').getByText('Open Mafia in its own tab')).toBeVisible();
});
