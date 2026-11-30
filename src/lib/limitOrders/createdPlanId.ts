import { parseEventLogs, type Log } from "viem";
import { orderBookAbi } from "./abi";

/** The id of the recurring plan `owner` created in a transaction's logs, or null. Only the order book's own event counts. */
export function createdPlanId(logs: Log[], orderBook: string, owner: string): string | null {
  const mine = parseEventLogs({ abi: orderBookAbi, eventName: "DcaCreated", logs }).find(
    (l) => l.address.toLowerCase() === orderBook.toLowerCase() && String((l.args as { owner?: string }).owner).toLowerCase() === owner.toLowerCase()
  );
  const id = (mine?.args as { id?: bigint } | undefined)?.id;
  return id === undefined ? null : String(id);
}
