/** PDF → plain text in the browser (D12). pdfjs-dist is loaded only when a PDF is chosen, via the page's import map. */

const PDFJS = "pdfjs-dist/build/pdf.min.mjs";
const WORKER = "/node_modules/pdfjs-dist/build/pdf.worker.min.mjs";
const STOP_AT_CHARS = 200_000; // far above the notes limit; avoids walking a huge document

export async function pdfToText(buf: ArrayBuffer): Promise<string> {
  const pdfjs = await import(/* @vite-ignore */ PDFJS);
  pdfjs.GlobalWorkerOptions.workerSrc = WORKER;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  let out = "";
  for (let i = 1; i <= doc.numPages && out.length < STOP_AT_CHARS; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
      if (typeof item.str === "string") out += item.str + (item.hasEOL ? "\n" : " ");
    }
    out += "\n\n";
  }
  return out;
}
