import { describe, it, expect } from "vitest";
import { choosePack, DEFAULT_PACK_ID } from "../choosepack.js";
import { SAMPLE_PACKS } from "../packs.js";

const ids = [...SAMPLE_PACKS.map((p) => p.id), "notes"];
const http = SAMPLE_PACKS.find((p) => p.mode === "revise")!.id;

describe("choosePack (C19)", () => {
  it("the default is the interview pack and it is in the menu", () => {
    expect(DEFAULT_PACK_ID).toBe("ai-engineer");
    expect(SAMPLE_PACKS.find((p) => p.id === DEFAULT_PACK_ID)?.mode).toBe("interview");
  });

  it("empty storage and no query selects ai-engineer", () => {
    expect(choosePack(null, null, ids)).toBe("ai-engineer");
  });

  it("a stored HTTP pack still wins", () => {
    expect(choosePack(null, http, ids)).toBe(http);
  });

  it("a valid query wins over the stored value", () => {
    expect(choosePack(http, "notes", ids)).toBe(http);
  });

  it("invalid query and invalid stored values fall back to the default", () => {
    expect(choosePack("nope", "gone", ids)).toBe("ai-engineer");
    expect(choosePack("", "", ids)).toBe("ai-engineer");
  });

  it("an invalid query falls back to a valid stored value", () => {
    expect(choosePack("nope", http, ids)).toBe(http);
  });

  it("without the default in the menu the first option is used", () => {
    expect(choosePack(null, null, [http, "notes"])).toBe(http);
    expect(choosePack(null, null, [])).toBe("");
  });
});
