import { describe, expect, it } from "bun:test";

import { MemoryCache } from "./memory.ts";

const cache = (maxBytes: number) =>
  new MemoryCache<string>(maxBytes, (value) => value.length);

describe("MemoryCache", () => {
  it("drops the least recently used entries past its budget", () => {
    const memory = cache(8);
    memory.set("a", "aaaa");
    memory.set("b", "bbbb");
    memory.get("a");

    memory.set("c", "cccc");

    expect(memory.get("a")).toBe("aaaa");
    expect(memory.get("b")).toBeUndefined();
    expect(memory.get("c")).toBe("cccc");
  });

  it("counts a replaced entry once", () => {
    const memory = cache(8);
    memory.set("a", "aaaa");
    memory.set("a", "aaaa");

    memory.set("b", "bbbb");

    expect(memory.get("a")).toBe("aaaa");
    expect(memory.get("b")).toBe("bbbb");
  });

  it("doesn't keep an entry larger than its budget", () => {
    const memory = cache(4);
    memory.set("a", "aaaa");

    memory.set("b", "bbbbb");

    expect(memory.get("a")).toBe("aaaa");
    expect(memory.get("b")).toBeUndefined();
  });

  it("frees a removed entry's bytes", () => {
    const memory = cache(4);
    memory.set("a", "aaaa");
    memory.remove("a");
    memory.remove("missing");

    memory.set("b", "bbbb");

    expect(memory.get("a")).toBeUndefined();
    expect(memory.get("b")).toBe("bbbb");
  });
});
