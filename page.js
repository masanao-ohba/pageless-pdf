// Runs inside the page being saved. Every change is recorded and undone by restore().
(() => {
  if (globalThis.__pagelessPdf) return;

  const MARGIN = 32;
  const LOAD_LIMIT_MS = 20000;
  const WATCHDOG_MS = 180000;
  const FONT = 'PagelessPdfJP';
  // kana, kanji and full-width symbols only; Latin text keeps its font
  const JAPANESE = 'U+3000-30FF, U+31F0-31FF, U+3400-4DBF, U+4E00-9FFF, U+F900-FAFF, U+FF00-FFEF';

  // The site's own @page margins and page breaks would split the result
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    @page { margin: 0 !important; size: auto !important; }
    *, *::before, *::after {
      transition: none !important; content-visibility: visible !important; page: auto !important;
      break-before: auto !important; break-after: auto !important; break-inside: auto !important;
      print-color-adjust: exact !important;
    }`);

  let styles = new Map();
  let fonts = [];
  let scrolls = [];
  let target = null;
  let heights = null;
  let watchdog = 0;

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const root = () => document.scrollingElement ?? document.documentElement;
  const parentOf = (el) => el.assignedSlot ?? el.parentElement ?? el.getRootNode().host ?? null;

  function set(el, props) {
    if (!el.style) return;
    if (!styles.has(el)) styles.set(el, el.getAttribute('style'));
    for (const [name, value] of Object.entries(props)) el.style.setProperty(name, value, 'important');
  }

  function* walk(node) {
    for (const el of node.children) {
      yield el;
      if (el.shadowRoot) yield* walk(el.shadowRoot);
      yield* walk(el);
    }
  }

  const isScroller = (el, css = getComputedStyle(el)) =>
    /auto|scroll|overlay/.test(css.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.clientHeight > 0;

  /** Returns the inner scroll area if the site scrolls that instead of the whole page */
  function findScroller() {
    const doc = root();
    const screen = innerWidth * innerHeight;
    let best = null;
    for (const el of walk(document.body)) {
      const area = el.clientWidth * el.clientHeight;
      if (area < screen * 0.3 || el.tagName === 'TEXTAREA' || !isScroller(el)) continue;
      if (!best || area > best.clientWidth * best.clientHeight) best = el;
    }
    return best && best.scrollHeight > doc.scrollHeight ? best : doc;
  }

  function findArticle(scroller) {
    if (scroller !== root()) return scroller;
    const total = document.body.innerText.length;
    const found = [...document.querySelectorAll('main, [role="main"], article')]
      .filter((el) => el.innerText.length > total * 0.4)
      .sort((a, b) => b.innerText.length - a.innerText.length)[0];
    return found ?? document.body;
  }

  /** Scrolls to the end so that late-loading content appears */
  async function load() {
    clearTimeout(watchdog);
    watchdog = setTimeout(restore, WATCHDOG_MS);
    const scroller = findScroller();
    scrolls.push([scroller, scroller.scrollTop, scroller.scrollLeft]);
    for (const img of document.querySelectorAll('img[loading="lazy"]')) img.loading = 'eager';

    const deadline = Date.now() + LOAD_LIMIT_MS;
    const step = Math.max(200, scroller.clientHeight * 0.8);
    let complete = false;
    for (let top = 0; Date.now() < deadline;) {
      scroller.scrollTo({ top, behavior: 'instant' });
      await wait(50);
      if (top + scroller.clientHeight < scroller.scrollHeight) { top += step; continue; }
      const before = scroller.scrollHeight;
      await wait(500);
      if (scroller.scrollHeight <= before) { complete = true; break; }
    }
    scroller.scrollTo({ top: 0, behavior: 'instant' });
    const images = [...document.images].filter((img) => !img.complete);
    await Promise.race([Promise.allSettled(images.map((img) => img.decode())), wait(5000)]);
    return { complete };
  }

  function addStyles() {
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }

  async function addFont(base64, weight) {
    const face = new FontFace(FONT, Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)), { weight, unicodeRange: JAPANESE });
    document.fonts.add(await face.load());
    fonts.push(face);
  }

  /** Kana tells Japanese from Chinese, whose characters must not be drawn with a Japanese font */
  const isJapanese = () => /[\u3041-\u30ff]/.test(document.body.innerText);

  function useLightFonts() {
    for (const el of [document.documentElement, ...walk(document.documentElement)]) {
      const current = getComputedStyle(el).fontFamily;
      let family = current;
      // On a Japanese macOS, monospace can be Osaka-Mono, which gets embedded whole
      if (!family.includes('Menlo')) family = family.replace(/(^|, )monospace\b/, '$1Menlo, monospace');
      if (fonts.length && !family.includes(FONT)) family = `${FONT}, ${family}`;
      if (family !== current) set(el, { 'font-family': family }); // otherwise inherited from the parent
    }
  }

  function unroll(contentOnly) {
    const scroller = findScroller();
    target = contentOnly ? findArticle(scroller) : document.body;

    const path = [];
    for (let el = scroller === root() ? target : scroller; el; el = parentOf(el)) path.push(el);

    // Hiding a menu can change the width of the content next to it, so remember the current widths
    const widths = new Map(path.map((el) => [el, el.offsetWidth]));
    const isPageRoot = (el) => el === document.body || el === document.documentElement;

    for (const el of path) {
      const parent = parentOf(el);
      if (!parent || parent === document.documentElement || el === target && target === document.body) continue;
      for (const sibling of parent.children) {
        if (sibling === el || /^(SCRIPT|STYLE|LINK|TEMPLATE)$/.test(sibling.tagName)) continue;
        const { width, height } = sibling.getBoundingClientRect();
        if (!width || !height) continue; // leave invisible parts alone, such as SVG icon definitions
        if (contentOnly) set(sibling, { display: 'none' });
        else if (scroller !== root()) set(sibling, { height: `${height}px`, 'box-sizing': 'border-box', 'align-self': 'flex-start' });
      }
    }

    for (const el of path) {
      const css = getComputedStyle(el);
      const props = { height: 'auto', 'max-height': 'none', 'min-height': 'auto', overflow: 'visible', contain: 'none' };
      if (/absolute|fixed/.test(css.position)) Object.assign(props, { position: 'relative', inset: 'auto' });
      if (!isPageRoot(el)) Object.assign(props, { width: `${widths.get(el)}px`, 'max-width': 'none', 'box-sizing': 'border-box', flex: 'none' });
      if (contentOnly && el === target && !isPageRoot(el)) props['margin-top'] = `${MARGIN}px`; // room above the first line
      set(el, props);
    }

    for (const el of [...walk(target)]) expand(el, contentOnly);
    dispatchEvent(new Event('resize'));
    scroller.dispatchEvent(new Event('scroll'));
  }

  function expand(el, contentOnly) {
    if (!(el instanceof HTMLElement) || el.tagName === 'TEXTAREA') return;
    const css = getComputedStyle(el);
    if (css.display === 'none') return;

    if (css.position === 'fixed') {
      set(el, contentOnly ? { display: 'none' } : { position: 'absolute' });
      if (contentOnly) return;
    } else if (css.position === 'sticky') {
      const isInputBar = css.bottom !== 'auto' && el.querySelector('textarea, [contenteditable="true"], input[type="text"]');
      set(el, contentOnly && isInputBar ? { display: 'none' } : { position: 'relative', inset: 'auto' });
    }

    if (isScroller(el, css)) set(el, { height: 'auto', 'max-height': 'none', overflow: 'visible' });

    if (/auto|scroll|overlay/.test(css.overflowX) && el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
      const lines = [el, ...walk(el)].filter((x) => /^(pre|nowrap)$/.test(getComputedStyle(x).whiteSpace));
      if (el.closest('pre') || el.querySelector('pre, code')) {
        for (const x of lines) set(x, { 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' });
      } else {
        const zoom = Math.max(0.4, el.clientWidth / el.scrollWidth);
        for (const child of el.children) set(child, { zoom: String(zoom) });
      }
      set(el, { overflow: 'visible' });
    }
  }

  async function settle() {
    for (let i = 0, last = -1; i < 20; i++) {
      await wait(100);
      const now = root().scrollHeight;
      if (now === last) return;
      last = now;
    }
  }

  // A tall element keeps its height whatever its min-height: 100vh becomes, so compare the computed limits too
  const heightOf = (el) => {
    const css = getComputedStyle(el);
    return `${el.offsetHeight} ${css.minHeight} ${css.maxHeight}`;
  };

  async function recordHeights() {
    await settle();
    const elements = [document.documentElement, document.body, ...walk(document.body)].filter((el) => el instanceof HTMLElement && el.offsetHeight);
    heights = new Map(elements.map((el) => [el, [el.offsetHeight, heightOf(el)]]));
    return innerHeight;
  }

  function findViewportHeights() {
    for (const [el, [, before]] of heights) if (heightOf(el) === before) heights.delete(el);
  }

  function pinHeights() {
    for (const [el, [height]] of heights) {
      set(el, { height: `${height}px`, 'min-height': '0', 'max-height': 'none', 'box-sizing': 'border-box' });
    }
    heights = null;
  }

  function measure(contentOnly) {
    const width = document.documentElement.clientWidth;
    const all = { left: 0, top: 0, right: width, bottom: 0 };
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    const add = (rect) => {
      if (rect.width < 1 || rect.height < 1) return;
      box.left = Math.min(box.left, rect.left + scrollX);
      box.right = Math.max(box.right, rect.right + scrollX);
      box.top = Math.min(box.top, rect.top + scrollY);
      box.bottom = Math.max(box.bottom, rect.bottom + scrollY);
    };
    const range = document.createRange();
    for (const el of walk(target)) {
      const css = getComputedStyle(el);
      if (css.visibility !== 'visible' || css.opacity === '0' || css.clip !== 'auto' || css.clipPath !== 'none') continue;
      const rect = el.getBoundingClientRect();
      const painted = css.backgroundImage !== 'none' || !/^rgba\(.*, 0\)$|^transparent$/.test(css.backgroundColor)
        || parseFloat(css.borderTopWidth) || parseFloat(css.borderLeftWidth);
      if (/^(IMG|VIDEO|CANVAS|IFRAME|TABLE|HR|svg)$/.test(el.tagName) || (painted && rect.width < width * 0.95)) add(rect);
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
        range.selectNodeContents(node);
        add(range.getBoundingClientRect());
      }
    }
    const height = Math.ceil(Math.max(root().scrollHeight, Number.isFinite(box.bottom) ? box.bottom + MARGIN : 0));
    all.bottom = height;
    const crop = contentOnly && box.right > box.left ? {
      left: Math.max(0, box.left - MARGIN), top: Math.max(0, box.top - MARGIN),
      right: Math.min(width, box.right + MARGIN), bottom: Math.min(height, box.bottom + MARGIN),
    } : all;
    return { width, height, box: crop, title: document.title };
  }

  function restore() {
    clearTimeout(watchdog);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets].filter((x) => x !== sheet);
    for (const [el, style] of styles) {
      el.getAttribute('style'); // without this read, an empty style attribute is left behind
      if (style === null) el.removeAttribute('style');
      else el.setAttribute('style', style);
    }
    for (const face of fonts) document.fonts.delete(face);
    for (const [el, top, left] of scrolls) el.scrollTo({ top, left, behavior: 'instant' });
    styles = new Map();
    fonts = [];
    scrolls = [];
    target = heights = null;
  }

  document.addEventListener('pageless-pdf-restore', restore);
  globalThis.__pagelessPdf = { load, addStyles, isJapanese, addFont, useLightFonts, unroll, settle, recordHeights, findViewportHeights, pinHeights, measure, restore };
})();
