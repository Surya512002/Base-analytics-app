/**
 * What a finished swap really delivered, read from the chain: the balance of the received token before
 * and after. The RPC can lag a moment behind the receipt, so the later read is retried until it moves.
 * Anything that can't be read stays null (shown as a dash).
 */
export async function readReceived(
  read: () => Promise<bigint>,
  before: bigint | null,
  tries = 5,
  delayMs = 1500
): Promise<{ got: bigint | null; holding: bigint | null }> {
  let holding: bigint | null = null;
  for (let i = 0; i < tries; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, delayMs));
    const now = await read().catch(() => null);
    if (now == null) continue;
    holding = now;
    if (before == null) break;
    if (now > before) return { got: now - before, holding };
  }
  // A balance that never moved is probably a lagging read, so it is not presented as current.
  return { got: null, holding: before == null ? holding : null };
}
