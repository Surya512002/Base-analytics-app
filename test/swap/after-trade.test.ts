import { describe, expect, it } from "vitest";
import { readReceived } from "@/lib/swap/after-trade";

const reads = (...values: (bigint | Error)[]) => async () => {
  const v = values.length > 1 ? values.shift()! : values[0];
  if (v instanceof Error) throw v;
  return v;
};

describe("readReceived", () => {
  it("reports what arrived, waiting out a lagging or failed read", async () => {
    expect(await readReceived(reads(100n, new Error("rpc"), 150n), 100n, 5, 0)).toEqual({ got: 50n, holding: 150n });
  });

  it("shows nothing rather than a stale balance when it never moves", async () => {
    expect(await readReceived(reads(100n), 100n, 3, 0)).toEqual({ got: null, holding: null });
  });

  it("still shows the holding when the starting balance was unreadable", async () => {
    expect(await readReceived(reads(150n), null, 3, 0)).toEqual({ got: null, holding: 150n });
  });
});
