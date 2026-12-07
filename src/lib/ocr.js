// Reading codes from a picture with tesseract.js. The page must load
// vendor/tesseract/tesseract.min.js first, which defines the global `Tesseract`.
//
// It reads in two passes. The first reads the whole sheet to find where the codes are.
// The second reads each code again on its own, cut out of the original image and scaled to
// a size Tesseract reads best, allowing only the characters a code can contain.
import { extractCodes } from "./codes.js";

export const DEFAULTS = {
  pageWidth: 2000, // first pass: enlarge images narrower than this...
  pageMaxScale: 3, // ...by no more than this
  codeHeight: 48, // second pass: scale each code so its box is this many pixels high
  secondPass: true,
  stretch: false, // grey and stretch the contrast; made no difference on test sheets
  lowConfidence: 80, // codes read with less confidence than this (0-100) are flagged
};
const CODE_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789-";
// Something that may be a code, allowing for OCR mistakes: 3-5 characters, a dash-like
// mark, 3-5 characters.
const MAYBE_CODE = /^[^\s]{0,2}?[A-Za-z0-9|!]{3,5}\s?[\p{Pd}~_.]\s?[A-Za-z0-9|!]{3,5}[^\s]{0,2}$/u;

/**
 * Cuts `rect` (in the bitmap's pixels) out of `bitmap`, scales it by `scale`, and with `stretch`
 * turns it grey and stretches the contrast. Returns a PNG blob.
 */
export async function prepare(bitmap, scale, rect = { x: 0, y: 0, w: bitmap.width, h: bitmap.height }, stretch = true) {
  const width = Math.max(1, Math.round(rect.w * scale));
  const height = Math.max(1, Math.round(rect.h * scale));
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#fff"; // transparent areas and padding become white
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, rect.x, rect.y, rect.w, rect.h, 0, 0, width, height);
  if (!stretch) return canvas.convertToBlob({ type: "image/png" });

  const image = ctx.getImageData(0, 0, width, height);
  const px = image.data;
  const grey = new Uint8ClampedArray(width * height);
  const histogram = new Uint32Array(256);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    const g = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]);
    grey[j] = g;
    histogram[g]++;
  }
  // Map the 1st..99th percentile of brightness onto the full range.
  const lo = percentile(histogram, grey.length * 0.01);
  const hi = percentile(histogram, grey.length * 0.99);
  const range = Math.max(1, hi - lo);
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    px[i] = px[i + 1] = px[i + 2] = ((grey[j] - lo) * 255) / range;
    px[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

function percentile(histogram, count) {
  let seen = 0;
  for (let v = 0; v < 256; v++) {
    seen += histogram[v];
    if (seen >= count) return v;
  }
  return 255;
}

/** Boxes (in first-pass pixels) of words, or pairs and triples of words, that may be codes. */
export function findCodeBoxes(blocks) {
  const boxes = [];
  for (const block of blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const words = line.words ?? [];
        for (let i = 0; i < words.length; i++) {
          // OCR sometimes splits a code at the dash into two or three words.
          for (let n = 1; n <= 3 && i + n <= words.length; n++) {
            const group = words.slice(i, i + n);
            const text = group.map((w) => w.text).join(n === 1 ? "" : " ");
            if (!MAYBE_CODE.test(text)) continue;
            boxes.push({
              text,
              confidence: Math.min(...group.map((w) => w.confidence)),
              x0: Math.min(...group.map((w) => w.bbox.x0)),
              y0: Math.min(...group.map((w) => w.bbox.y0)),
              x1: Math.max(...group.map((w) => w.bbox.x1)),
              y1: Math.max(...group.map((w) => w.bbox.y1)),
            });
            i += n - 1;
            break;
          }
        }
      }
    }
  }
  return boxes;
}

/**
 * An OCR reader. `base` is the URL of the vendor/tesseract/ folder, ending in "/".
 * The tesseract worker starts on the first read and is reused after that.
 */
export function createOcr({ base, ...overrides }) {
  const opts = { ...DEFAULTS, ...overrides };
  let workerPromise = null;
  let onLog = null;

  function getWorker() {
    if (!workerPromise) {
      workerPromise = Tesseract.createWorker("eng", Tesseract.OEM.LSTM_ONLY, {
        workerPath: `${base}worker.min.js`,
        corePath: `${base}core`,
        langPath: `${base}lang`,
        workerBlobURL: false, // the extension's security policy does not allow blob: workers
        cacheMethod: "none", // the data ships with the extension, so there is nothing to cache
        gzip: true,
        logger: (m) => onLog?.(m),
      });
      workerPromise.catch(() => { workerPromise = null; });
    }
    return workerPromise;
  }

  async function readPage(worker, bitmap) {
    const scale = Math.min(opts.pageMaxScale, Math.max(1, opts.pageWidth / bitmap.width));
    // Sparse text: codes sit in scattered blocks next to pictures, not in paragraphs.
    await worker.setParameters({ tessedit_pageseg_mode: "11", tessedit_char_whitelist: "" });
    const { data } = await worker.recognize(await prepare(bitmap, scale, undefined, opts.stretch), {}, { text: true, blocks: true });
    return { scale, text: data.text, blocks: data.blocks };
  }

  async function readCode(worker, bitmap, box, pageScale) {
    // Back to the original image's pixels, with a margin around the code.
    const x0 = box.x0 / pageScale, y0 = box.y0 / pageScale;
    const x1 = box.x1 / pageScale, y1 = box.y1 / pageScale;
    const pad = (y1 - y0) * 0.4;
    const rect = {
      x: Math.max(0, x0 - pad),
      y: Math.max(0, y0 - pad),
      w: Math.min(bitmap.width, x1 + pad) - Math.max(0, x0 - pad),
      h: Math.min(bitmap.height, y1 + pad) - Math.max(0, y0 - pad),
    };
    const scale = Math.min(8, Math.max(0.5, opts.codeHeight / Math.max(1, y1 - y0)));
    const { data } = await worker.recognize(await prepare(bitmap, scale, rect, opts.stretch));
    const code = extractCodes(data.text)[0];
    return code ? { code, confidence: data.confidence } : null;
  }

  return {
    /**
     * Reads one image (Blob or File). `onProgress(fraction, status)` reports progress.
     * Returns { text, codes, unsure }: the first pass's text, the codes found, and those of
     * them that OCR was unsure of.
     */
    async read(blob, onProgress) {
      const bitmap = await createImageBitmap(blob);
      try {
        onLog = (m) => { if (m.status !== "recognizing text") onProgress?.(m.progress ?? 0, m.status ?? ""); };
        const worker = await getWorker();
        onProgress?.(0, "reading the image");
        const page = await readPage(worker, bitmap);
        const firstCodes = extractCodes(page.text);
        if (!opts.secondPass) return { text: page.text, codes: firstCodes, unsure: [] };

        const boxes = findCodeBoxes(page.blocks);
        await worker.setParameters({ tessedit_pageseg_mode: "7", tessedit_char_whitelist: CODE_CHARS });
        const codes = [];
        const unsure = new Set();
        for (let i = 0; i < boxes.length; i++) {
          onProgress?.(i / boxes.length, "reading each code");
          const second = await readCode(worker, bitmap, boxes[i], page.scale);
          const read = second ?? { code: extractCodes(boxes[i].text)[0], confidence: boxes[i].confidence };
          if (!read.code) continue;
          codes.push(read.code);
          if (read.confidence < opts.lowConfidence) unsure.add(read.code);
        }
        // Keep anything the first pass found that the second pass did not.
        const found = new Set(codes);
        const covered = new Set(boxes.flatMap((b) => extractCodes(b.text)));
        for (const c of firstCodes) {
          if (!found.has(c) && !covered.has(c)) { codes.push(c); unsure.add(c); }
        }
        const unique = [...new Set(codes)];
        return { text: page.text, codes: unique, unsure: unique.filter((c) => unsure.has(c)) };
      } finally {
        onLog = null;
        bitmap.close();
      }
    },
    async terminate() {
      const pending = workerPromise;
      workerPromise = null;
      if (pending) await (await pending).terminate();
    },
  };
}
