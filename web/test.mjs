// Opens the built page in Chrome and expects the verdicts the command line gives.
// Set CHROME to the browser's path if Chrome is not installed in the usual place.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2',
};
let tamper = false;

const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
  try {
    if (!file.startsWith(dist + path.sep)) throw new Error('Outside the page.');
    const bytes = await readFile(file);
    if (tamper && file.endsWith('.v5')) bytes[bytes.length - 1] ^= 1;
    response.setHeader('content-type', types[path.extname(file)] ?? 'application/octet-stream');
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
});

let browser;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { CHROME } = process.env;
  browser = await puppeteer.launch(CHROME ? { executablePath: CHROME } : { channel: 'chrome' });
});
test.after(async () => {
  await browser?.close();
  server.close();
});

async function open(width = 1280) {
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(String(error)));
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  await page.setViewport({ width, height: 900 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const text = (id) => page.$eval(`#${id}`, (element) => element.textContent);
  const ready = () => page.waitForSelector('#run:enabled');
  const rerun = async () => {
    await ready();
    await page.click('#run');
    await page.waitForSelector('#others:not([hidden])', { timeout: 60000 });
  };
  return { page, problems, text, ready, rerun };
}

test('the first note breaks and shows each failing input', async () => {
  const { page, problems, text, rerun } = await open();
  await rerun();
  assert.match(await text('status'), /^The claim is broken: 13 inputs/);
  assert.equal(await text('typical-count'), '0 of 20,000 differ');
  assert.equal(await text('limit-count'), '13 of 20,000 differ');
  assert.equal(await text('failure-title'), 'Different answer 1 of 13');
  assert.notEqual(await text('expected'), await text('actual'));
  await page.click('#previous');
  assert.equal(await text('failure-title'), 'Different answer 13 of 13');
  assert.match(await text('other-claims'), /Held: published reads 400000[^]*Not checked:/);
  assert.deepEqual(problems, []);
  await page.close();
});

test('the corrected note holds, also after the first one was run', async () => {
  const { page, problems, text, ready, rerun } = await open(360);
  await rerun();
  await page.click('[value=revised]');
  await ready();
  assert.equal(await text('limit-count'), 'Not run yet');
  await rerun();
  assert.match(await text('status'), /^The claim held\./);
  assert.equal(await text('limit-count'), '0 of 20,000 differ');
  assert.equal(await page.$eval('#failure', (element) => element.hidden), true);
  const spill = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(spill <= 0, `the page is ${spill}px too wide for a phone`);
  assert.deepEqual(problems, []);
  await page.close();
});

test('switching notes during a run does not mix the two', async () => {
  const { page, text, ready, rerun } = await open();
  await ready();
  await page.click('#run');
  await page.click('[value=revised]');
  await rerun();
  assert.match(await text('status'), /^The claim held\./);
  assert.equal(await text('limit-count'), '0 of 20,000 differ');
  await page.close();
});

test('refuses an image with one changed bit', async () => {
  tamper = true;
  try {
    const { page, text } = await open();
    await page.waitForFunction(() => /could not be checked/.test(document.querySelector('#receipt').textContent));
    assert.equal(await page.$eval('#run', (button) => button.disabled), true);
    assert.match(await text('receipt'), /could not be checked/);
    await page.close();
  } finally {
    tamper = false;
  }
});
