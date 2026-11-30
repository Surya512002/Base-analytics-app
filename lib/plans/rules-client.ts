import { rulesMessage, type PlanRules } from "@/limit-orders/shared/planRules";

/** Sign a plan's rules (no gas) and save them. Throws if the owner declines or they cannot be stored. */
export async function savePlanRules(a: {
  chainId: number;
  orderBook: string;
  planId: string;
  /** null removes the rules. */
  rules: PlanRules | null;
  sign: (message: string) => Promise<string>;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const message = rulesMessage({ chainId: a.chainId, orderBook: a.orderBook, planId: a.planId, rules: a.rules, issuedAt });
  const signature = await a.sign(message);
  const r = await (a.fetchImpl ?? fetch)("/api/plans/rules", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chainId: a.chainId, planId: a.planId, rules: a.rules, issuedAt, signature }),
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!r.ok || !j.ok) throw new Error(j.error ?? "Could not save the rules.");
}
