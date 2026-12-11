import TokenLogo from "@/components/ui/TokenLogo";
import { protocolLogoAddress } from "@/lib/lending/protocol-logos";

/** A protocol's brand mark, or its initials when it has no token on Base. */
export default function ProtocolLogo({ name, size = 24, className = "" }: { name: string; size?: number; className?: string }) {
  return <TokenLogo address={protocolLogoAddress(name)} symbol={name.replace(/[^A-Za-z ]/g, "")} size={size} alt="" className={`shrink-0 ${className}`} />;
}
