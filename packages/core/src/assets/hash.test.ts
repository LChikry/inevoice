import { describe, expect, it } from "vitest";
import { assetHash, blobHash, STREAM_FROM } from "./asset";

describe("blobHash", () => {
  it("names a Blob's bytes as assetHash does, below and above the streaming size", async () => {
    for (const size of [1, 1000, STREAM_FROM - 1, STREAM_FROM, STREAM_FROM * 2 + 17]) {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i += 4093) bytes[i] = (i * 31) & 0xff;
      const got = await blobHash(new Blob([bytes]));
      expect(got, `${size} bytes`).toEqual({ hash: await assetHash(bytes), size });
    }
  });
});
