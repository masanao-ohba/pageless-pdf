// Stands in for the many extensions that put a frame of their own into pages
const host = document.createElement('div');
host.id = 'other-extension';
host.attachShadow({ mode: 'closed' }).innerHTML = `<iframe src="${chrome.runtime.getURL('f.html')}"></iframe>`;
document.body.append(host);
