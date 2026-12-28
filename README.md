# Pageless PDF

A Chrome extension that saves the page you are viewing as **one continuous PDF page**, in the colors you see on screen.

![The same chat page saved two ways. Chrome's own PDF cuts off the right side and everything below the first screen. Pageless PDF shows the whole conversation on one page.](docs/comparison.png)

- **No page breaks.** Code, tables and paragraphs are never split between pages.
- **The whole content.** Areas that scroll inside the page, such as chat histories, are saved to the end.
- **On-screen colors.** Dark themes stay dark.
- **Real text.** You can select, copy and search it.
- **Nothing is uploaded.** The PDF is made inside your browser.

## Install

The extension is not in the Chrome Web Store. Load it from this repository:

1. On this page, choose **Code → Download ZIP**, and unzip it somewhere you will keep it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder, the one that contains `manifest.json`.
4. Pin **Pageless PDF** from the puzzle icon in the toolbar.

Requires Chrome 118 or later. It also works in Dia.

## Use

<img src="docs/popup.png" width="310" alt="The popup, with two quality options, two checkboxes and a Save PDF button">

Open the page you want, click the toolbar icon (or press `Alt+Shift+P`, `Option+Shift+P` on a Mac), and click **Save PDF**. Your settings are remembered.

| Setting | What it does |
|---|---|
| Match the screen | Keeps the page's own fonts. |
| Smaller file | Replaces the font of Japanese text with BIZ UDGothic, and the default code font with Menlo where it is installed. On a Mac this can shrink a Japanese page a lot: a long test page went from 2.7 MB to 59 KB. Images are not compressed. |
| Leave out menus and input boxes | Saves only the main content and trims the side margins. Turn it off if something you need is missing. |
| Always ask where to save | Opens the save dialog every time. |

While it works, Chrome shows a bar saying that the extension started debugging the browser. This is expected: extensions can reach Chrome's PDF function only through its debugging interface. The bar goes away when the PDF is done, and **Cancel** stops the save.

## Permissions and privacy

The extension asks for powerful permissions. This is what each one is for:

| Permission | Why it is needed |
|---|---|
| `debugger` | To prepare the page and create the PDF |
| Access to all sites, `scripting` | To set aside frames that other extensions put into the page, which would otherwise block saving |
| `tabs` | To find the page to save and show its title |
| `downloads` | To save the file |
| `storage` | To remember your settings |

It changes only the tab you save, only after you click **Save PDF**, and disconnects when it finishes. It sends no data anywhere and has no analytics.

## Limits

- Browser settings pages and the Chrome Web Store cannot be saved.
- Scroll areas inside a frame from another site are not extended.
- Acrobat limits the length of a page, so very long pages are scaled down to fit. Zoom in to read them. Pages taller than about 192,000 pixels cannot be saved.
- Loading stops after 20 seconds. If the end of a long page may be missing, the popup tells you.

## If something goes wrong

- **The save fails:** the popup shows the reason after "Details:". Please include that line when you open an issue.
- **Part of the page is missing:** turn off **Leave out menus and input boxes** and save again.
- **Another extension acts strangely on the page afterwards:** reload the page. Its frames were set aside during the save and then put back.

## Development

There is no build step and there are no dependencies. Edit the files, then reload the extension in `chrome://extensions`.

| File | Role |
|---|---|
| `popup.html`, `popup.js` | Settings and the save button |
| `background.js` | Runs the save: connects to the tab, prints, downloads |
| `page.js` | Runs in the page: loads everything, unrolls scroll areas, and puts it all back |
| `pdf.js` | Trims the PDF page to the content |
| `_locales/en/messages.json` | All text shown to the user |

The tests drive a real Chrome in a temporary profile, separate from your own. They were written for macOS and need Node.js, Google Chrome and [Poppler](https://poppler.freedesktop.org/) (`brew install poppler`).

```sh
./test/all.sh                                             # everything
node test/run.mjs chat-small-content                      # one scenario
node test/run.mjs --url https://example.com screen name   # a public page, saved to test/out/
```

## License

[MIT](LICENSE). The bundled BIZ UDGothic fonts are under the [SIL Open Font License 1.1](fonts/OFL.txt).
