import { describe, expect, it } from "vitest";

import { parseCheckpointRequest } from "./open-workspace";

describe("parseCheckpointRequest", () => {
  it("accepts only a complete request", () => {
    const request = { root: "/p", hash: "a".repeat(40), nonce: 1 };
    expect(parseCheckpointRequest(JSON.stringify(request))).toEqual(request);
    for (const raw of [null, "", "{", "null", "[]", JSON.stringify({ root: "/p", hash: 3, nonce: 1 })]) expect(parseCheckpointRequest(raw)).toBeNull();
  });
});
