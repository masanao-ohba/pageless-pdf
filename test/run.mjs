// node test/run.mjs [scenario]                          e.g. chat-small-content; all of them when omitted
// node test/run.mjs --url <URL> [screen|small] [name]   save a public page to test/out/
// Needs Google Chrome (or CHROME=<path>) and poppler. HEADFUL=1 shows the window.
// Presses the real toolbar button and popup, in a temporary profile separate from your own Chrome.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pages } from './pages.mjs';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'test/out');
fs.mkdirSync(out, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pageless-pdf-'));
const downloads = path.join(profile, 'downloads');
fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
fs.writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
const [first = '', realUrl, realMode = 'screen', realName = 'real'] = process.argv.slice(2);
const real = first === '--url' ? new URL(realUrl).href : null;
const only = real ? '' : first;
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = http.createServer((request, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8');
  response.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
  response.end(pages[request.url.slice(1)] ?? '');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = spawn(chrome, [...(process.env.HEADFUL ? [] : ['--headless=new']), '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  `--user-data-dir=${profile}`, '--no-first-run', ...(real ? [] : ['--disable-background-networking']), '--window-size=1200,800', 'about:blank'],
{ stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
let failed = 0;
const finish = () => { browser.kill(); server.close(); process.exit(failed ? 1 : 0); };
setTimeout(() => { console.log('FAIL timed out'); failed++; finish(); }, 100000);

let id = 0;
let buffer = '';
const pending = new Map();
browser.stdio[4].on('data', (data) => {
  buffer += data;
  const parts = buffer.split('\0');
  buffer = parts.pop();
  for (const part of parts) {
    const message = JSON.parse(part);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  }
});
const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  pending.set(++id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
  browser.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
});
const evaluate = async (session, expression) => {
  const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, session);
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};
const attach = async (targetId) => (await cdp('Target.attachToTarget', { targetId, flatten: true })).sessionId;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'OK' : 'FAIL'} ${name} ${detail}`); };

/** window: open the popup as its own window, as Dia does; cancel: press Cancel on the warning bar midway; frames: another extension has a frame in the page */
async function save(name, options) {
  const label = `${name}-${options.mode}-${options.contentOnly ? 'content' : 'full'}${options.window ? '-window' : ''}${options.cancel ? '-cancel' : ''}${options.frames ? '-frames' : ''}`;
  if (only && label !== only) return null;
  const { targetId } = await cdp('Target.createTarget', { url: real ?? `${base}/${name}` });
  await sleep(500);
  const session = await attach(targetId);
  while (!(await evaluate(session, `location.protocol.startsWith('http') && document.readyState === 'complete'`).catch(() => false))) await sleep(200);
  await sleep(real ? 1500 : 300);
  const before = await evaluate(session, 'document.documentElement.outerHTML.replace(/<div id="more">.*?<\\/div>/s,"")');
  if (options.window) {
    await cdp('Target.createTarget', { url: `chrome-extension://${extension}/popup.html`, newWindow: true });
  } else {
    const { targetInfos: tabs } = await cdp('Target.getTargets', { filter: [{ type: 'tab' }] });
    const tab = tabs.find((t) => t.url.startsWith(real ? new URL(real).origin : `${base}/${name}`));
    await cdp('Extensions.triggerAction', { id: extension, targetId: tab.targetId });
  }
  let popup;
  for (let i = 0; i < 30 && !popup; i++) {
    await sleep(100);
    popup = (await cdp('Target.getTargets')).targetInfos.find((t) => t.url.endsWith('/popup.html'));
  }
  const ui = await attach(popup.targetId);
  while (await evaluate(ui, `document.getElementById('save')?.disabled ?? true`)) await sleep(50);
  const started = Date.now();
  await evaluate(ui, `chrome.storage.session.remove('last')`);
  check('popup names the page', (await evaluate(ui, `document.getElementById('target').textContent`)).length > 4);
  if (options.frames) check('a frame of another extension blocks attaching', await evaluate(ui, `(async()=>{
    const tabId=(await chrome.tabs.query({})).find((t)=>t.url.startsWith('${base}')).id;
    try{await chrome.debugger.attach({tabId},'1.3');await chrome.debugger.detach({tabId});return false}catch(e){return /different extension/.test(e.message)}})()`));
  await evaluate(ui, `(()=>{const f=document.getElementById('form');f.elements.mode.value='${options.mode}';
    f.elements.contentOnly.checked=${options.contentOnly};document.getElementById('save').click()})()`);
  if (options.cancel) {
    await sleep(2500);
    const { targetInfos } = await cdp('Target.getTargets');
    const worker = await attach(targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(extension)).targetId);
    await evaluate(worker, `chrome.debugger.getTargets().then((all)=>chrome.debugger.detach({tabId:all.find((t)=>t.attached&&t.url.startsWith('http')).tabId}))`);
  }
  const cancelled = await evaluate(ui, `chrome.i18n.getMessage('cancelled')`);
  let text = '';
  while (!text && Date.now() - started < 20000) {
    await sleep(150);
    text = await evaluate(ui, `(()=>{const s=document.getElementById('status');return document.getElementById('save').disabled||!s.textContent?'':s.className+'|'+s.textContent})()`)
      .catch(async () => { // the popup closed: read the result it left
        const { targetInfos } = await cdp('Target.getTargets');
        const worker = targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(extension));
        return evaluate(await attach(worker.targetId), `chrome.storage.session.get('last').then(({last})=>last?(last.ok?'':'error')+'|(popup closed) '+last.text:'')`);
      });
  }
  if (!text) {
    text = `error|no response ${await evaluate(ui, `(async()=>document.getElementById('status').textContent+JSON.stringify(await chrome.downloads.search({})).slice(0,600))()`).catch((e) => e.message)}`;
  }
  console.log(`\n== ${label}: ${text.replace(/\n/g, ' ')} ${((Date.now() - started) / 1000).toFixed(1)}s`);
  const after = await evaluate(session, 'document.documentElement.outerHTML.replace(/<div id="more">.*?<\\/div>/s,"")');
  const same = name === 'virtual' || real || before === after; // pages that keep changing cannot be compared
  let at = 0;
  while (!same && before[at] === after[at]) at++;
  check('page is restored', same, same ? '' : `${before.length} → ${after.length} chars\n   before: ${before.slice(Math.max(0, at - 60), at + 80)}\n   after:  ${after.slice(Math.max(0, at - 60), at + 80)}`);
  if (options.frames) {
    const { root: dom } = await cdp('DOM.getDocument', { depth: -1, pierce: true }, session);
    check('the frame of the other extension is back', JSON.stringify(dom).includes('f.html'));
  }
  await cdp('Target.closeTarget', { targetId });
  if (options.cancel) { check('reports the cancellation', text.endsWith(cancelled)); return null; }
  const [file] = fs.existsSync(downloads) ? fs.readdirSync(downloads) : [];
  check('PDF is saved', Boolean(file) && !text.startsWith('error'), file);
  if (!file) return null;
  const pdf = path.join(out, `${label}.pdf`);
  fs.renameSync(path.join(downloads, file), pdf);
  const info = execFileSync('pdfinfo', [pdf], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const [, w, h] = info.match(/Page size:\s+([\d.]+) x ([\d.]+)/).map(Number);
  const pdfText = execFileSync('pdftotext', ['-raw', pdf, '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  check('one page within the size limit', /Pages:\s+1\n/.test(info) && h <= 14401, `${w} x ${h}pt ${fs.statSync(pdf).size >> 10}KB`);
  const fonts = execFileSync('pdffonts', [pdf], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return { text: pdfText.replace(/\s+/g, ''), pdf, fonts, size: fs.statSync(pdf).size, w, h };
}
const has = (r, ...words) => words.forEach((x) => check(`contains ${x}`, r.text.includes(x)));
const lacks = (r, ...words) => words.forEach((x) => check(`leaves out ${x}`, !r.text.includes(x)));
/** Background color near the top left */
const background = (pdf) => {
  const ppm = execFileSync('pdftoppm', ['-r', '30', '-x', '2', '-y', '2', '-W', '1', '-H', '1', pdf], { maxBuffer: 1 << 26 });
  return [...ppm.subarray(-3)].map((v) => v.toString(16).padStart(2, '0')).join('');
};

let extension;
try {
  await sleep(1000);
  if (only.endsWith('-frames')) await cdp('Extensions.loadUnpacked', { path: path.join(root, 'test/other-extension') });
  ({ id: extension } = await cdp('Extensions.loadUnpacked', { path: root }));

  if (real) {
    await save(realName, { mode: realMode, contentOnly: true });
  } else {
    const chat = await save('chat', { mode: 'screen', contentOnly: true });
    if (chat) {
      has(chat, '経路の復習', 'HERO_TEXT', '段落259', 'CODE_END', 'LAZY_END');
      lacks(chat, 'SIDEBAR_TEXT', 'HEADER_TEXT', 'INPUT_TEXT');
      check('dark background is kept', background(chat.pdf) === '1b1d22', background(chat.pdf));
    }
    const small = await save('chat', { mode: 'small', contentOnly: true });
    if (small) {
      has(small, '段落259', 'LAZY_END');
      check('light font is used', /BIZUDGothic/.test(small.fonts));
      check('file is small', small.size < 300 * 1024, `${small.size >> 10}KB`);
    }
    const full = await save('chat', { mode: 'screen', contentOnly: false });
    if (full) has(full, 'SIDEBAR_TEXT', 'HEADER_TEXT', 'LAZY_END');

    const own = await save('chat', { mode: 'small', contentOnly: true, window: true });
    if (own) has(own, '段落259', 'LAZY_END');
    await save('chat', { mode: 'screen', contentOnly: true, cancel: true });

    const frames = await save('chat', { mode: 'small', contentOnly: true, frames: true });
    if (frames) has(frames, '段落259', 'LAZY_END');

    const article = await save('article', { mode: 'screen', contentOnly: true });
    if (article) { has(article, 'MAIN_TITLE', '段落40', 'TABLE_END', 'DOC_END'); lacks(article, 'SIDEBAR_TEXT'); }

    const grid = await save('grid', { mode: 'screen', contentOnly: true });
    if (grid) {
      has(grid, 'GRID_TITLE', '段落40');
      lacks(grid, 'SIDEBAR_TEXT', 'TOC_TEXT');
      check('content keeps its width', grid.w > 500, `${grid.w}pt`);
    }

    const chinese = await save('chinese', { mode: 'small', contentOnly: true });
    if (chinese) { has(chinese, 'CHINESE_TITLE'); check('Chinese keeps its own font', !/BIZUDGothic/.test(chinese.fonts)); }

    const virtual = await save('virtual', { mode: 'screen', contentOnly: true });
    if (virtual) check('every row is included', (virtual.text.match(/ROW_\d+_/g) ?? []).length === 300, `${(virtual.text.match(/ROW_\d+_/g) ?? []).length} rows`);
  }
} catch (error) {
  failed++;
  console.log('FAIL', error.stack);
}
console.log(failed ? `\n${failed} failed` : '\nAll passed');
finish();
