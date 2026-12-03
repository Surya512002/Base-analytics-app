import { describe, expect, it } from "vitest";
import { POST } from "@/app/api/mcp/route";

const post = (body: string) =>
  POST(new Request("http://localhost/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body }));

describe("MCP route", () => {
  it("answers an unreadable body at once instead of hanging", async () => {
    const res = await post("{nope");
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe(-32700);
  });

  it("still serves a good request", async () => {
    const res = await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("voucher_prepare_redeem");
  });
});
