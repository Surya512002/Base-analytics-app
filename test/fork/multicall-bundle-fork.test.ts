/**
 * Which batches may go through Multicall3 for a browser wallet, on real Base in simulation only
 * (eth_simulateV1; nothing is signed or sent). Multicall3 becomes msg.sender: calls that act for
 * the user fail there, while an ETH swap naming the user as recipient plus ETH transfers works.
 */
import { describe, expect, it } from "vitest";
import { createPublicClient, erc20Abi, http, parseEther, parseUnits } from "viem";
import { base } from "viem/chains";
import { buildAaveV4SupplyCollateral } from "@/lib/lending/aave-v4/calls";
import { AAVE_V4_RESERVES, AAVE_V4_USDC_RESERVE_ID, AAVE_V4_SPOKE_ABI, AAVE_V4_SPOKE } from "@/lib/lending/aave-v4/constants";
import { encodeAerodromeBuy, AERODROME_ROUTER } from "@/lib/launchpad/aerodrome";
import { encodeExactInputSingle, SWAP_ROUTER_02 } from "@/lib/launchpad/uniswap";
import { encodeSlipstreamBuy, SLIPSTREAM_SWAP_ROUTER } from "@/lib/launchpad/slipstream";
import { LAUNCHPAD_TREASURY } from "@/lib/constants/launchpad";
import {
  buildContractCall,
  buildNativeTransferCall,
  bundleCallsViaMulticall3,
  encodeContractCall,
  finalizeAppTransactionBatch,
  MULTICALL3_ADDRESS,
  type ContractCall,
} from "@/lib/utils/tx";

const RPC = process.env.ZAP_RPC_URL || "https://base-rpc.publicnode.com";
const client = createPublicClient({ chain: base, transport: http(RPC, { timeout: 60_000 }) });
/** Morpho Blue publicly holds the stock tokens. */
const HOLDER = "0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb" as const;
const BUYER = "0x1111111111111111111111111111111111111111" as const;
const USDC = AAVE_V4_RESERVES.USDC.address as `0x${string}`;
const WETH = "0x4200000000000000000000000000000000000006" as const;
const raw = (calls: ContractCall[]) => calls.map((c) => ({ to: c.to, data: c.data, value: c.value ?? BigInt(0) }));

describe("Multicall3 bundling (real Base)", { timeout: 300_000 }, () => {
  it("Aave V4 supply + collateral: works from the user, reverts through Multicall3", async () => {
    let stock: { address: `0x${string}`; id: bigint; amount: bigint } | null = null;
    for (const r of Object.values(AAVE_V4_RESERVES)) {
      if (r.id === AAVE_V4_USDC_RESERVE_ID) continue;
      const balance = await client.readContract({ address: r.address as `0x${string}`, abi: erc20Abi, functionName: "balanceOf", args: [HOLDER] });
      if (balance > BigInt(1000)) {
        stock = { address: r.address as `0x${string}`, id: r.id, amount: balance / BigInt(1000) };
        break;
      }
    }
    expect(stock).not.toBeNull();
    const [approve, ...action] = finalizeAppTransactionBatch(
      buildAaveV4SupplyCollateral({ token: stock!.address, reserveId: stock!.id, amount: stock!.amount, user: HOLDER, needsApproval: true, collateralAlreadyOn: false })
    );

    const direct = await client.simulateCalls({ account: HOLDER, calls: raw([approve!, ...action]) });
    expect(direct.results.map((r) => r.status)).toEqual(["success", "success", "success"]);

    const bundled = await client.simulateCalls({ account: HOLDER, calls: raw([approve!, bundleCallsViaMulticall3(action)]) });
    expect(bundled.results.map((r) => r.status)).toEqual(["success", "failure"]);

    // Withdraw-style calls fail the same way: Multicall3 may not act for the user.
    const lockOff = encodeContractCall(AAVE_V4_SPOKE, AAVE_V4_SPOKE_ABI, "setUsingAsCollateral", [stock!.id, true, HOLDER]);
    const alone = await client.simulateCalls({ account: HOLDER, calls: raw([bundleCallsViaMulticall3([lockOff, lockOff])]) });
    expect(alone.results[0]!.status).toBe("failure");
  });

  it("ETH swap + ETH fee through Multicall3: the user receives the tokens, nothing stays behind", async () => {
    const amountIn = parseEther("0.001");
    const fee = parseEther("0.0000025");
    const common = { tokenOut: USDC, recipient: BUYER, amountOutMinimum: parseUnits("0.1", 6) };
    const swaps = [
      [SWAP_ROUTER_02, encodeExactInputSingle({ ...common, tokenIn: WETH, amountIn, fee: 500 })],
      [AERODROME_ROUTER, encodeAerodromeBuy({ ...common, stable: false })],
      [SLIPSTREAM_SWAP_ROUTER, encodeSlipstreamBuy({ ...common, amountIn, tickSpacing: 100 })],
    ] as const;
    const balanceOf = (token: `0x${string}`, owner: `0x${string}`) => encodeContractCall(token, erc20Abi, "balanceOf", [owner]);
    const probes = [balanceOf(USDC, BUYER), balanceOf(USDC, MULTICALL3_ADDRESS), balanceOf(WETH, MULTICALL3_ADDRESS)];

    for (const [router, data] of swaps) {
      const tx = bundleCallsViaMulticall3([buildContractCall(router, data, amountIn), buildNativeTransferCall(LAUNCHPAD_TREASURY, fee)]);
      const sim = await client.simulateCalls({
        account: BUYER,
        calls: raw([...probes, tx, ...probes]),
        stateOverrides: [{ address: BUYER, balance: parseEther("1") }],
      });
      sim.results.forEach((r, i) => expect(r.status, `${router} step ${i}`).toBe("success"));
      const [userBefore, mcUsdcBefore, mcWethBefore, , userAfter, mcUsdcAfter, mcWethAfter] = sim.results.map((r) => BigInt((r as { data: string }).data || "0x0"));
      expect(userAfter! - userBefore!).toBeGreaterThan(BigInt(0));
      expect(mcUsdcAfter).toBe(mcUsdcBefore);
      expect(mcWethAfter).toBe(mcWethBefore);
    }
  });
});
