const t = chrome.i18n.getMessage;
document.documentElement.lang = t('@@ui_locale').replace('_', '-');
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);

const form = document.getElementById('form');
const button = document.getElementById('save');
const status = document.getElementById('status');

const show = (text, isError = false) => {
  status.textContent = text;
  status.classList.toggle('error', isError);
};

/**
 * The tab to save. Some browsers (Dia, for one) open the popup as a window of its own, where
 * "the active tab of this window" is the popup itself, so skip it and take the last used tab.
 */
async function findTarget() {
  const own = chrome.runtime.getURL('');
  const tabs = (await chrome.tabs.query({ active: true })).filter((tab) => !(tab.url || tab.pendingUrl || '').startsWith(own));
  const here = tabs.find((tab) => tab.windowId === currentWindow.id);
  return here ?? tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
}

async function showTarget() {
  const tab = await findTarget();
  const label = document.getElementById('target');
  label.textContent = label.title = tab ? t('target', [tab.title || tab.url]) : t('noTarget');
}

async function forgetLast() {
  await chrome.storage.session.remove('last');
  await chrome.action.setBadgeText({ text: '' });
}

const currentWindow = await chrome.windows.getCurrent();
const { options } = await chrome.storage.local.get('options');
if (options) {
  form.elements.mode.value = options.mode;
  form.elements.contentOnly.checked = options.contentOnly;
  form.elements.saveAs.checked = options.saveAs;
}
const { last } = await chrome.storage.session.get('last');
if (last) {
  show(last.text, !last.ok);
  await forgetLast();
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'progress') show(message.text);
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const chosen = {
    mode: form.elements.mode.value,
    contentOnly: form.elements.contentOnly.checked,
    saveAs: form.elements.saveAs.checked,
  };
  button.disabled = true;
  show('');
  await chrome.storage.local.set({ options: chosen });
  const tab = await findTarget();
  const reply = tab
    ? await chrome.runtime.sendMessage({ type: 'save', tabId: tab.id, options: chosen })
    : { ok: false, text: t('noTarget') };
  show(reply.text, !reply.ok);
  await forgetLast();
  button.disabled = false;
});

await showTarget();
addEventListener('focus', showTarget); // the tab may change while the popup stays open
button.disabled = false; // not clickable until everything above is ready
button.focus();
