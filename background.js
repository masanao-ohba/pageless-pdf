import { countPages, cropPage } from './pdf.js';

const t = chrome.i18n.getMessage;
const PT_PER_PX = 72 / 96;
const MAX_PAGE_PT = 14400; // longest side Acrobat can handle
const MIN_SCALE = 0.1;     // lower limit of printToPDF

let running = false;

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.type !== 'save') return;
  if (running) {
    reply({ ok: false, text: t('busy') });
    return;
  }
  running = true;
  badge('…');
  save(message.tabId, message.options)
    .then((text) => ({ ok: true, text }), (error) => { console.error(error); return { ok: false, text: explain(error) }; })
    .then(async (result) => {
      badge(result.ok ? '' : '!');
      await chrome.storage.session.set({ last: result }); // shown on the next open if the popup was closed
      reply(result);
    })
    .finally(() => { running = false; });
  return true;
});

const badge = (text) => chrome.action.setBadgeText({ text });
const progress = (text) => chrome.runtime.sendMessage({ type: 'progress', text }).catch(() => {}); // nobody listens when the popup is closed

const OTHER_EXTENSION = /URL of different extension/i;

function explain(error) {
  const text = error.message ?? String(error);
  if (/USER_CANCELED|canceled by the user/i.test(text)) return t('declined');
  if (/not attached|Detached/i.test(text)) return t('cancelled');
  let reason = t('failed');
  if (OTHER_EXTENSION.test(text)) reason = t('failedOtherExtension');
  else if (/Another debugger/i.test(text)) reason = t('failedDebugger');
  else if (/chrome:\/\/|extensions gallery|webstore/i.test(text)) reason = t('failedRestricted');
  return `${reason}\n${t('details', [text])}`;
}

async function save(tabId, options) {
  // keep the service worker alive while the save dialog is open
  const keepAlive = setInterval(chrome.runtime.getPlatformInfo, 20000);
  try {
    const { bytes, title, complete } = await makePdf(tabId, options);
    progress(t('stepSave'));
    await download(bytes, `${fileName(title)}.pdf`, options.saveAs);
    const notes = [t('saved', [formatSize(bytes.length)])];
    if (!complete) notes.push(t('maybePartial'));
    return notes.join('\n');
  } finally {
    clearInterval(keepAlive);
  }
}

/** Rearranges the page, makes the PDF, and puts the page back before returning */
async function makePdf(tabId, options) {
  const debuggee = { tabId };
  const send = (method, params = {}) => chrome.debugger.sendCommand(debuggee, method, params);
  let page;
  const hidden = await attach(debuggee);
  try {
    page = await openPageWorld(send);

    progress(t('stepLoad'));
    const { complete } = await page('load');

    progress(t('stepJoin'));
    await page('addStyles');
    if (options.mode === 'small') {
      if (await page('isJapanese')) {
        await page('addFont', await readBase64('fonts/BIZUDGothic-Regular.ttf'), '400');
        await page('addFont', await readBase64('fonts/BIZUDGothic-Bold.ttf'), '700');
      }
      await page('useLightFonts');
    }
    await page('unroll', options.contentOnly);
    await send('Emulation.setEmulatedMedia', { media: 'screen' });
    await pinViewportHeights(send, page);
    const layout = await page('measure', options.contentOnly);

    progress(t('stepPrint'));
    return { bytes: await print(send, layout), title: layout.title, complete };
  } finally {
    await restore(debuggee, send, page);
    if (hidden) await runInFrames(tabId, returnExtensionFrames).catch(console.warn);
  }
}

/**
 * Chromium refuses to attach to a page that contains a frame of another extension. Only in that
 * case, take those frames out first. Returns whether frames were taken out.
 */
async function attach(debuggee) {
  try {
    await chrome.debugger.attach(debuggee, '1.3');
    return false;
  } catch (error) {
    if (!OTHER_EXTENSION.test(error.message)) throw error;
  }
  for (let attempt = 1; ; attempt++) {
    await runInFrames(debuggee.tabId, removeExtensionFrames);
    await new Promise((resolve) => setTimeout(resolve, 100));
    try {
      await chrome.debugger.attach(debuggee, '1.3');
      return true;
    } catch (error) {
      if (attempt < 10 && OTHER_EXTENSION.test(error.message)) continue; // some extensions put their frame straight back
      await runInFrames(debuggee.tabId, returnExtensionFrames).catch(console.warn);
      throw error;
    }
  }
}

const runInFrames = (tabId, func) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func });

// The next two functions run inside the page
function removeExtensionFrames() {
  const removed = (globalThis.__pagelessPdfFrames ??= []);
  const search = (node) => {
    for (const el of [...node.children]) {
      if (el.tagName === 'IFRAME' && /^(chrome-)?extension:/.test(el.src)) {
        const mark = document.createComment('');
        el.replaceWith(mark);
        removed.push([mark, el]);
        continue;
      }
      const shadow = el instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(el);
      if (shadow) search(shadow);
      search(el);
    }
  };
  search(document.documentElement);
}

function returnExtensionFrames() {
  for (const [mark, el] of globalThis.__pagelessPdfFrames ?? []) mark.replaceWith(el);
  globalThis.__pagelessPdfFrames = [];
}

/** Runs page.js isolated from the page's own scripts and returns a way to call its functions */
async function openPageWorld(send) {
  const { frameTree } = await send('Page.getFrameTree');
  const { executionContextId: contextId } = await send('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'pageless-pdf' });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const source = await fetch(chrome.runtime.getURL('page.js'));
  await evaluate(await source.text());
  return (method, ...args) => evaluate(`__pagelessPdf.${method}(...${JSON.stringify(args)})`);
}

async function restore(debuggee, send, page) {
  try {
    await page?.('restore');
  } catch {
    // Detached from the warning bar: attach again and send the event page.js listens for
    await chrome.debugger.attach(debuggee, '1.3').catch(console.warn);
    await send('Runtime.evaluate', { expression: "document.dispatchEvent(new Event('pageless-pdf-restore'))" }).catch(console.warn);
  }
  await chrome.debugger.detach(debuggee).catch(() => {}); // already detached
}

/** In print, vh means the paper height, so pin elements that follow the viewport height to their current height */
async function pinViewportHeights(send, page) {
  const height = await page('recordHeights');
  await send('Emulation.setDeviceMetricsOverride', { width: 0, height: height + 400, deviceScaleFactor: 0, mobile: false });
  try {
    await page('settle');
    await page('findViewportHeights');
  } finally {
    await send('Emulation.clearDeviceMetricsOverride');
  }
  await page('settle');
  await page('pinHeights');
}

async function print(send, { width, height, box }) {
  let paper = height;
  for (let attempt = 0; attempt < 4; attempt++) {
    const scale = Math.min(1, MAX_PAGE_PT / (paper * PT_PER_PX));
    if (scale < MIN_SCALE) throw new Error(t('tooLong'));
    const { stream } = await send('Page.printToPDF', {
      printBackground: true, scale,
      paperWidth: (width * scale) / 96, paperHeight: (paper * scale) / 96,
      marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0,
      generateTaggedPDF: false, transferMode: 'ReturnAsStream',
    });
    const bytes = await readStream(send, stream);
    if (countPages(bytes) === 1) {
      const pt = PT_PER_PX * scale;
      // the page grew in print: keep everything down to the bottom
      const bottom = attempt === 0 ? box.bottom : paper;
      return cropPage(bytes, { left: box.left * pt, right: box.right * pt, top: box.top * pt, bottom: bottom * pt });
    }
    paper = Math.ceil(paper * (attempt === 0 ? 1.01 : 1.1)) + 40;
  }
  throw new Error(t('notOnePage'));
}

async function readStream(send, handle) {
  const chunks = [];
  for (let eof = false; !eof;) {
    const part = await send('IO.read', { handle, size: 1 << 20 });
    chunks.push(part.base64Encoded ? decode(part.data) : new TextEncoder().encode(part.data));
    eof = part.eof;
  }
  await send('IO.close', { handle });
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

const decode = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

function encode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function readBase64(path) {
  const response = await fetch(chrome.runtime.getURL(path));
  return encode(new Uint8Array(await response.arrayBuffer()));
}

async function download(bytes, filename, saveAs) {
  const url = `data:application/pdf;base64,${encode(bytes)}`;
  const id = await chrome.downloads.download({ url, filename, saveAs });
  for (;;) {
    const [item] = await chrome.downloads.search({ id });
    if (item.state === 'complete') return;
    if (item.state === 'interrupted') throw new Error(item.error);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

function fileName(title) {
  const name = title.replace(/[\\/:*?"<>|~\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  return [...name].slice(0, 80).join('').trim() || 'page';
}

const formatSize = (n) => (n < 1 << 20 ? `${Math.ceil(n / 1024)}KB` : `${(n / (1 << 20)).toFixed(1)}MB`);
