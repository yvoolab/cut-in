import { describe, it, expect } from "vitest";
import { docxToText, documentXmlToText } from "../docx.js";
import { loadNotesFile, MAX_NOTES_CHARS } from "../radio.js";
import { parseQuestions } from "../notes.js";
import { CoachContentSource } from "../content.js";
import { CoachDrillHandler } from "../drill.js";
import type { Pack } from "../packs.js";

const enc = new TextEncoder();

/** Raw-deflate bytes using the web-standard CompressionStream. */
async function deflateRaw(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Minimal zip writer: entries are [name, bytes, deflate?]. */
async function zip(entries: [string, Uint8Array, boolean][]): Promise<ArrayBuffer> {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, raw, deflate] of entries) {
    const data = deflate ? await deflateRaw(raw) : raw;
    const nm = enc.encode(name);
    const lh = new Uint8Array(30);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, deflate ? 8 : 0, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nm.length, true);
    const ch = new Uint8Array(46);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, deflate ? 8 : 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nm.length, true);
    cv.setUint32(42, offset, true);
    locals.push(lh, nm, data);
    centrals.push(ch, nm);
    offset += 30 + nm.length + data.length;
  }
  const cd = concat(centrals);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cd.length, true);
  ev.setUint32(16, offset, true);
  const all = concat([...locals, cd, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}

const XML =
  '<w:document><w:body>' +
  '<w:p><w:r><w:t>What is a "rate limit"?</w:t></w:r></w:p>' +
  '<w:p><w:r><w:t xml:space="preserve">Tom &amp; </w:t></w:r><w:r><w:t>Jerry &lt;3 &#65;</w:t></w:r></w:p>' +
  "<w:p><w:r><w:tab/></w:r></w:p>" +
  "<w:p><w:r><w:t>Last line.</w:t></w:r></w:p>" +
  "</w:body></w:document>";

const docxBuf = () =>
  zip([
    ["[Content_Types].xml", enc.encode("<x/>"), false],
    ["word/document.xml", enc.encode(XML), true],
  ]);

describe("docx extraction (DD-T26)", () => {
  it("turns paragraphs into lines and decodes entities", async () => {
    expect(await docxToText(await docxBuf())).toBe('What is a "rate limit"?\nTom & Jerry <3 A\nLast line.');
  });
  it("reads a stored (uncompressed) entry", async () => {
    const buf = await zip([["word/document.xml", enc.encode(XML), false]]);
    expect(await docxToText(buf)).toContain("Last line.");
  });
  it("documentXmlToText ignores non-text tags", () => {
    expect(documentXmlToText("<w:p><w:tab/><w:t>a</w:t></w:p>")).toBe("a");
  });
  it("rejects a corrupt zip and a zip without document.xml", async () => {
    await expect(docxToText(new Uint8Array(50).buffer)).rejects.toThrow();
    await expect(docxToText(await zip([["other.xml", enc.encode("x"), false]]))).rejects.toThrow();
  });
});

describe("loadNotesFile formats (DD-T26, DD-T27)", () => {
  const bin = (name: string, buf: ArrayBuffer) => ({
    name,
    size: buf.byteLength,
    text: async () => "",
    arrayBuffer: async () => buf,
  });

  it("loads a .docx", async () => {
    const r = await loadNotesFile(bin("notes.docx", await docxBuf()));
    expect(r.ok && r.text).toContain("Last line.");
  });
  it("reports a corrupt .docx plainly", async () => {
    const r = await loadNotesFile(bin("bad.docx", new Uint8Array(50).buffer));
    expect(r).toEqual({ ok: false, error: "Could not read that file." });
  });
  it("uses the injected PDF extractor; empty PDF text is a plain error", async () => {
    const ok = await loadNotesFile(bin("a.pdf", new ArrayBuffer(4)), async () => "Term: def");
    expect(ok).toEqual({ ok: true, text: "Term: def" });
    const empty = await loadNotesFile(bin("scan.pdf", new ArrayBuffer(4)), async () => " \n ");
    expect(empty.ok).toBe(false);
    expect(!empty.ok && empty.error).toMatch(/No text found/);
  });
  it("maps an encrypted PDF to a plain message", async () => {
    const r = await loadNotesFile(bin("a.pdf", new ArrayBuffer(4)), async () => {
      throw Object.assign(new Error("x"), { name: "PasswordException" });
    });
    expect(r).toEqual({ ok: false, error: "That PDF is password protected." });
  });
  it("cuts long text at the limit with a visible note", async () => {
    const long = "a".repeat(MAX_NOTES_CHARS + 10);
    const r = await loadNotesFile({ name: "a.txt", size: long.length, text: async () => long });
    expect(r.ok && r.text.length).toBe(MAX_NOTES_CHARS);
    expect(r.ok && r.note).toContain(`first ${MAX_NOTES_CHARS} characters used`);
  });
});

describe("Use as: interview questions (DD-T28)", () => {
  it("builds an interview pack from lines ending with ?", () => {
    const p = parseQuestions("Intro line\n1. Why this role?\n- What is a closure?\nnot a question.\n  Tell me about yourself?  \n");
    expect(p.mode).toBe("interview");
    expect(p.segments.map((s) => s.text)).toEqual(["Why this role?", "What is a closure?", "Tell me about yourself?"]);
  });
  it("yields no segments when there are no questions", () => {
    expect(parseQuestions("just notes.\nmore.").segments).toEqual([]);
  });
});

describe("test me without facts (DD-T29)", () => {
  const pack: Pack = { id: "n", title: "t", mode: "revise", segments: [{ text: "Caching stores copies close to the user." }] };
  const reply = (body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status: 200 })) as typeof fetch;

  it("asks the agent for quiz items when a fetch is available", async () => {
    let sent = "";
    const f = (async (_u: unknown, init?: RequestInit) => {
      sent = String(init?.body);
      return new Response(JSON.stringify({ text: "", action: "quiz", items: [{ q: "What does caching store?", a: "copies" }] }), { status: 200 });
    }) as typeof fetch;
    const h = new CoachDrillHandler(new CoachContentSource(pack), f);
    const r = await h.handle("test me");
    expect(JSON.parse(sent).mode).toBe("agent");
    expect(r.quizNow).toEqual([{ id: "n:ai:what-does-caching-store", question: "What does caching store?", answer: "copies" }]);
  });
  it("keeps the old reply offline or when the agent gives no items", async () => {
    for (const f of [undefined, reply({ text: "hi" }), (async () => new Response("", { status: 503 })) as typeof fetch]) {
      const h = new CoachDrillHandler(new CoachContentSource(pack), f);
      const r = await h.handle("test me");
      expect(r.quizNow).toBeUndefined();
      expect(r.responseText).toMatch(/Nothing to test on yet/);
    }
  });
});
