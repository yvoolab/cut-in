/** DOCX → plain text (D12). Browser-native only: zip directory + DecompressionStream, no dependency. */

const u16 = (v: DataView, o: number): number => v.getUint16(o, true);
const u32 = (v: DataView, o: number): number => v.getUint32(o, true);

/** Bytes of one zip entry (stored or deflate), found through the central directory. Throws on a corrupt zip. */
async function readZipEntry(buf: ArrayBuffer, wanted: string): Promise<Uint8Array> {
  const bytes = new Uint8Array(buf);
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (u32(v, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip file");
  let p = u32(v, eocd + 16);
  for (let n = u16(v, eocd + 10); n > 0; n--) {
    if (p + 46 > bytes.length || u32(v, p) !== 0x02014b50) throw new Error("bad zip directory");
    const method = u16(v, p + 10);
    const size = u32(v, p + 20);
    const nameLen = u16(v, p + 28);
    const next = p + 46 + nameLen + u16(v, p + 30) + u16(v, p + 32);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name === wanted) {
      const local = u32(v, p + 42);
      if (u32(v, local) !== 0x04034b50) throw new Error("bad zip entry");
      const start = local + 30 + u16(v, local + 26) + u16(v, local + 28);
      const data = bytes.slice(start, start + size);
      if (method === 0) return data;
      if (method !== 8) throw new Error("unsupported zip compression");
      const ds = new DecompressionStream("deflate-raw" as CompressionFormat);
      const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds));
      return new Uint8Array(await out.arrayBuffer());
    }
    p = next;
  }
  throw new Error("word/document.xml not found");
}

const decodeEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/**
 * Text of the `<w:t>` runs, one line per `<w:p>` paragraph (D19). Soft breaks `<w:br/>` / `<w:cr/>` also
 * start a new line and a run-level `<w:tab/>` becomes a space. Tab-stop definitions (`<w:tab w:val=…/>`
 * inside `<w:tabs>`) carry attributes and are deliberately not matched.
 */
export function documentXmlToText(xml: string): string {
  const lines: string[] = [];
  const token = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:br|cr)\b[^>]*>|<w:tab\s*\/>/g;
  for (const para of xml.split("</w:p>")) {
    let text = "";
    for (const m of para.matchAll(token)) {
      if (m[1] !== undefined) text += decodeEntities(m[1]);
      else text += m[0].startsWith("<w:tab") ? " " : "\n";
    }
    for (const part of text.split("\n")) {
      const line = part.trim();
      if (line.length > 0) lines.push(line);
    }
  }
  return lines.join("\n");
}

export async function docxToText(buf: ArrayBuffer): Promise<string> {
  const xml = new TextDecoder().decode(await readZipEntry(buf, "word/document.xml"));
  return documentXmlToText(xml);
}
