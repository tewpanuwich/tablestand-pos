import { PosApp } from "@/components/pos-app";

/** The whole POS is a client app behind the PIN sign-in; the server only sends this static shell. */
export default function Page() {
  return <PosApp />;
}
