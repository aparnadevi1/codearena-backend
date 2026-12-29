const { test, expect } = require("@playwright/test");
const { startBrowserStack } = require("../../tests/fixtures/browser-stack");
const fs = require("node:fs");
const path = require("node:path");
let stack;
test.skip(!process.env.TEST_MONGODB_URI || !process.env.TEST_REDIS_URL, "Browser integration requires isolated MongoDB/Redis test configuration");
test.beforeAll(async () => { stack = await startBrowserStack(); });
test.afterAll(async () => { if (stack) await stack.close(); });
const correct = "print(sum(map(int, input().split())))\n";
let accountCounter = 0;
async function register(page, email = 'browser-' + (++accountCounter) + '@example.com') {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Practice User');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Browser practice password 77!');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  return { email, password: 'Browser practice password 77!' };
}
async function openSum(page) {
  await page.goto(stack.url);
  await page.getByRole('button', { name: /Sum Two Integers/ }).first().click();
  await register(page);
  await expect(page.getByLabel('Solution code')).toBeVisible();
}

test('React receives queued and final live results, reconnects with a fresh ticket, and retains the result after reload', async ({ page, browser }) => {
  const errors = [], requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => requests.push({ url: request.url(), headers: request.headers() }));
  await openSum(page); await page.getByLabel('Solution code').fill(correct);
  stack.pause();
  try {
    await page.getByRole('button', { name: /Submit solution/ }).click();
    await expect(page.getByRole('heading', { name: 'Queued for evaluation' })).toBeVisible();
    await expect.poll(() => stack.sockets.io.sockets.sockets.size).toBeGreaterThan(0);
    const previousTickets = requests.filter((value) => value.url.endsWith('/socket-ticket')).length;
    stack.sockets.io.disconnectSockets(true);
    await expect.poll(() => requests.filter((value) => value.url.endsWith('/socket-ticket')).length, { timeout: 10000 }).toBeGreaterThan(previousTickets);
    await expect.poll(() => stack.sockets.io.sockets.sockets.size).toBeGreaterThan(0);
  } finally { stack.resume(); }
  await expect(page.getByRole('heading', { name: 'Accepted', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('4 of 4 test cases passed')).toBeVisible();
  await expect(page.getByText('Result saved', { exact: true })).toBeVisible();
  expect(requests.every((value) => !value.headers['x-admin-key'] && !value.headers['x-service-key'])).toBeTruthy();
  const html = await page.content(); expect(html).not.toContain(stack.admin); expect(html).not.toContain(stack.serviceKey);
  const id = await page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([key]) => key.startsWith('codearena-learning:active:') && localStorage.getItem(key) !== 'null')[1]).id);
  const outsider = await browser.newContext();
  try {
    const other = await outsider.newPage(); await other.goto(stack.url);
    const status = await other.evaluate(async (value) => (await fetch('/api/browser/submissions/' + value, { headers: { 'x-codearena-client': 'react' } })).status, id);
    expect(status).toBe(401);
  } finally { await outsider.close(); }
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Accepted', exact: true })).toBeVisible();
  await expect(page.getByLabel('Solution code')).toHaveValue(correct);
  await page.getByText('Case 2 · Hidden', { exact: true }).click();
  await expect(page.getByText('Hidden test input and output are kept private.').first()).toBeVisible();
  fs.mkdirSync(path.join(__dirname, '../../.cache/visual'), { recursive: true });
  await page.screenshot({ path: path.join(__dirname, '../../.cache/visual/frontend-desktop.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('HTTP refresh displays a wrong-answer result when WebSocket connections are blocked', async ({ page }) => {
  await page.routeWebSocket('**/socket.io/**', (socket) => socket.close());
  await openSum(page); await page.getByLabel('Solution code').fill('print(999)\n');
  await page.getByRole('button', { name: /Submit solution/ }).click();
  await expect(page.getByRole('heading', { name: 'Wrong answer', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('0 of 4 test cases passed')).toBeVisible();
});

test('Mobile layout preserves language drafts and has no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await openSum(page);
  await page.getByLabel('Solution code').fill(correct);
  await page.getByLabel('Programming language').selectOption('cpp');
  await page.getByLabel('Solution code').fill('// My C++ draft\n');
  await page.getByLabel('Programming language').selectOption('python'); await expect(page.getByLabel('Solution code')).toHaveValue(correct);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.screenshot({ path: path.join(__dirname, '../../.cache/visual/frontend-mobile.png'), fullPage: true });
});

test('Login and owned history survive gateway restart, logout clears private UI, and another account cannot read the submission', async ({ page, browser }) => {
  await page.goto(stack.url); const alice = await register(page);
  await page.getByRole('button', { name: /Sum Two Integers/ }).first().click();
  await page.getByLabel('Solution code').fill(correct); await page.getByRole('button', { name: /Submit solution/ }).click();
  await expect(page.getByRole('heading', { name: 'Accepted', exact: true })).toBeVisible({ timeout: 30000 });
  const record = await page.evaluate(() => JSON.parse(Object.entries(localStorage).find(([key, value]) => key.startsWith('codearena-learning:active:') && value !== 'null')[1]));
  await stack.restartGateway(); await page.reload();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Accepted', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Accepted', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Solution code')).not.toHaveValue(correct);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill(alice.email); await page.getByLabel('Password', { exact: true }).fill(alice.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await page.getByRole('region', { name: 'Your submissions' }).getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'Accepted', exact: true })).toBeVisible();
  const otherContext = await browser.newContext();
  try {
    const bob = await otherContext.newPage(); await bob.goto(stack.url); await register(bob);
    const statuses = await bob.evaluate(async (id) => Promise.all([
      fetch('/api/browser/submissions/' + id, { headers: { 'x-codearena-client': 'react' } }).then((r) => r.status),
      fetch('/api/browser/submissions/' + id + '/socket-ticket', { method: 'POST', headers: { 'x-codearena-client': 'react' } }).then((r) => r.status)
    ]), record.id);
    expect(statuses).toEqual([404, 404]);
    await expect(bob.getByText('No saved submissions yet.')).toBeVisible();
  } finally { await otherContext.close(); }
});
