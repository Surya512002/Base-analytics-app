import { createConfig, http } from "wagmi";
import { base, baseSepolia } from "wagmi/chains";
import { createBaseHttpTransport } from "@/lib/utils/base-rpc";
import { isLimitOrdersFeatureEnabled } from "@/src/lib/limitOrders/featureFlag";

// Same node list as the rest of the app, so a throttled mainnet.base.org falls over to a backup.
const baseTransport = createBaseHttpTransport();

// Support Base Sepolia when limit orders flag is enabled or in non-production environments
export const isOrdersFlagOn = isLimitOrdersFeatureEnabled();

const sepoliaRpc =
  process.env.NEXT_PUBLIC_BASE_SEPOLIA_RPC ||
  process.env.BASE_SEPOLIA_RPC_URL ||
  "https://sepolia.base.org";

const sepoliaTransport = http(sepoliaRpc, { retryCount: 2, timeout: 20_000 });

export const wagmiConfig = isOrdersFlagOn
  ? createConfig({
      chains: [base, baseSepolia],
      transports: {
        [base.id]: baseTransport,
        [baseSepolia.id]: sepoliaTransport,
      },
      ssr: true,
    })
  : createConfig({
      chains: [base],
      transports: {
        [base.id]: baseTransport,
      },
      ssr: true,
    });
