/**
 * A small PDF writer for invoices and receipts (FR-C10b, TC-040 s5). US Letter pages of text
 * lines and rules in the built-in Helvetica fonts, so no font files or dependencies are needed.
 * Content streams are left uncompressed; text is limited to printable Latin-1.
 */

export type PdfLine =
  | { kind: "text"; text: string; size?: number; bold?: boolean; right?: string; gap?: number }
  | { kind: "rule"; gap?: number }
  | { kind: "space"; gap: number };

const W = 612; // US Letter, points
const H = 792;
const M = 56;

function esc(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

/** Approximate Helvetica width, used only to right-align amounts. */
function width(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += /[0-9$.,]/.test(ch) ? 556 : /[il.,:;'|! ]/.test(ch) ? 278 : /[A-Z]/.test(ch) ? 667 : 520;
  return (w / 1000) * size;
}

export function renderPdf(title: string, lines: PdfLine[]): Uint8Array {
  // Review F-8: lines that would run past the bottom margin start a new page.
  const pages: string[][] = [[]];
  let ops = pages[0];
  let y = H - M;
  const room = (need: number) => {
    if (y - need >= M) return;
    ops = [];
    pages.push(ops);
    y = H - M;
  };
  for (const l of lines) {
    if (l.kind === "space") {
      y -= l.gap;
      continue;
    }
    if (l.kind === "rule") {
      room((l.gap ?? 6) + 10);
      y -= l.gap ?? 6;
      ops.push(`0.6 w ${M} ${y} m ${W - M} ${y} l S`);
      y -= 10;
      continue;
    }
    const size = l.size ?? 11;
    room(l.gap ?? size + 5);
    y -= l.gap ?? size + 5;
    const font = l.bold ? "/F2" : "/F1";
    ops.push(`BT ${font} ${size} Tf ${M} ${y.toFixed(1)} Td (${esc(l.text)}) Tj ET`);
    if (l.right) ops.push(`BT ${font} ${size} Tf ${(W - M - width(l.right, size)).toFixed(1)} ${y.toFixed(1)} Td (${esc(l.right)}) Tj ET`);
  }
  if (pages.length > 1)
    pages.forEach((pg, i) => pg.push(`BT /F1 9 Tf ${W - M - 60} ${M / 2} Td (Page ${i + 1} of ${pages.length}) Tj ET`));
  // Objects: 1 catalog, 2 pages, 3 and 4 fonts, 5 info, then a page and its content per page.
  const n = pages.length;
  const pageObj = (i: number) => 6 + i * 2;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Title (${esc(title)}) /Producer (Detailing booking system) >>`,
  ];
  pages.forEach((pg, i) => {
    const stream = pg.join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageObj(i) + 1} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
  });
  let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, "latin1");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(out, "latin1"));
}
