// Appends an incremental update to a PDF made by Chrome that replaces its visible area (MediaBox).
// The page content itself is left untouched.

const toText = (bytes) => new TextDecoder('latin1').decode(bytes);

export function countPages(bytes) {
  return (toText(bytes).match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
}

/** box: { left, top, right, bottom } in pt, measured from the top left */
export function cropPage(bytes, box) {
  const text = toText(bytes);
  const prev = text.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
  const trailer = text.slice(text.lastIndexOf('trailer')).match(/^trailer\s*<<([\s\S]*?)>>\s*startxref/);
  const typeAt = text.search(/\/Type\s*\/Page(?![A-Za-z])/);
  const start = text.lastIndexOf(' obj', typeAt);
  const head = text.slice(Math.max(0, start - 20), start).match(/(\d+) (\d+)$/);
  const end = text.indexOf('endobj', typeAt);
  if (!prev || !trailer || typeAt < 0 || !head || end < 0) throw new Error('Unexpected PDF structure');

  const [, number, generation] = head;
  const body = text.slice(start + 4, end);
  const media = body.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
  if (!media) throw new Error('No page size found in the PDF');

  const [width, height] = [Number(media[3]), Number(media[4])];
  const fix = (n) => Number(n.toFixed(2));
  const next = [
    fix(Math.max(0, box.left)), fix(Math.max(0, height - box.bottom)),
    fix(Math.min(width, box.right)), fix(Math.min(height, height - box.top)),
  ];
  const object = `${number} ${generation} obj${body.replace(media[0], `/MediaBox [${next.join(' ')}]`)}endobj\n`;
  const objectAt = bytes.length + 1;
  const xrefAt = objectAt + object.length;
  const update = `\n${object}xref\n${number} 1\n${String(objectAt).padStart(10, '0')} ${generation.padStart(5, '0')} n \n`
    + `trailer\n<<${trailer[1].replace(/\/Prev\s+\d+/, '')}\n/Prev ${prev[1]}>>\nstartxref\n${xrefAt}\n%%EOF\n`;

  const tail = Uint8Array.from(update, (c) => c.charCodeAt(0));
  const result = new Uint8Array(bytes.length + tail.length);
  result.set(bytes);
  result.set(tail, bytes.length);
  return result;
}
