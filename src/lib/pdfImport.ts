// Pulls positioned text and ruled lines out of a PDF with pdf.js, then hands
// them to the "Result Trends" parser. Everything runs on this device.
import type { Frame, HRule, PageContent, TextBox } from "./resultTrends";

// The parts of pdf.js used here. The browser passes the normal build
// (see pdfBrowser.ts); tests pass the Node build.
type PdfJs = typeof import("pdfjs-dist");

export type PdfContent = {
  pages: PageContent[];
  // Plain text, one line per text row, for the AI fallback. Lines with a date
  // of birth or record number are left out.
  text: string;
};

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

// Bounding boxes of the drawn paths, sorted into thin horizontal rules and large frames.
function shapes(pdfjs: PdfJs, fnArray: number[], argsArray: unknown[]): { rules: HRule[]; frames: Frame[] } {
  const { OPS } = pdfjs;
  const rules: HRule[] = [];
  const frames: Frame[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = IDENTITY;
  const coordCount: Record<number, number> = {
    [OPS.moveTo]: 2, [OPS.lineTo]: 2, [OPS.curveTo]: 6, [OPS.curveTo2]: 4,
    [OPS.curveTo3]: 4, [OPS.rectangle]: 4, [OPS.closePath]: 0,
  };

  fnArray.forEach((fn, i) => {
    const args = argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? IDENTITY;
    else if (fn === OPS.transform) ctm = multiply(ctm, args as Matrix);
    else if (fn === OPS.constructPath) {
      const ops = (args?.[0] ?? []) as number[];
      const coords = (args?.[1] ?? []) as number[];
      const pts: [number, number][] = [];
      let c = 0;
      for (const op of ops) {
        const n = coordCount[op] ?? 0;
        if (op === OPS.rectangle) {
          const [x, y, w, h] = coords.slice(c, c + 4);
          pts.push([x, y], [x + w, y + h]);
        } else {
          for (let k = 0; k < n; k += 2) pts.push([coords[c + k], coords[c + k + 1]]);
        }
        c += n;
      }
      if (pts.length === 0) return;
      const tp = pts.map(([x, y]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]);
      const xs = tp.map((p) => p[0]);
      const ys = tp.map((p) => p[1]);
      const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      const w = box.x1 - box.x0;
      const h = box.y1 - box.y0;
      if (h <= 2.5 && w >= 100) rules.push({ x0: box.x0, x1: box.x1, y: (box.y0 + box.y1) / 2 });
      else if (w >= 200 && h >= 40) frames.push(box);
    }
  });
  return { rules, frames };
}

const PRIVATE_LINE = /date of birth|\bdob\b|\bmrn\b|medical record/i;

function linesOf(items: TextBox[]): string[] {
  const rows: { y: number; parts: TextBox[] }[] = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.find((r) => Math.abs(r.y - it.y) < 3);
    if (row) row.parts.push(it);
    else rows.push({ y: it.y, parts: [it] });
  }
  return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.str).join("  ").trim()).filter(Boolean);
}

export async function readPdf(data: Uint8Array, pdfjs: PdfJs): Promise<PdfContent> {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const pages: PageContent[] = [];
  const text: string[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const items: TextBox[] = [];
      for (const it of tc.items) {
        if (!("str" in it) || !it.str.trim()) continue;
        items.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width });
      }
      const ops = await page.getOperatorList();
      pages.push({ items, ...shapes(pdfjs, ops.fnArray, ops.argsArray) });
      text.push(...linesOf(items).filter((l) => !PRIVATE_LINE.test(l)));
    }
  } finally {
    await doc.destroy();
  }
  return { pages, text: text.join("\n") };
}
