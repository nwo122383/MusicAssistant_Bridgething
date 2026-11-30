import type { ConnectionState } from "../types";

export type PairedPhone = { id: string; name: string };
export type PhoneConnectionControl = {
  refresh: () => Promise<void>;
  connect: (id: string) => Promise<void>;
  close: () => void;
};
export type RecoveryStatus = { kind: "phone" | "checking" | "server" | "audio" | "player" | "ready"; title: string };

export function recoveryStatus(options: {
  gatewayRequired: boolean; gateway?: boolean; state: ConnectionState;
  selectedPlayerId: string; phonePlayerId: string; playerAvailable: boolean;
}): RecoveryStatus {
  if (options.gatewayRequired && options.gateway === false) return { kind: "phone", title: "Phone disconnected" };
  if (options.gatewayRequired && options.gateway === undefined) return { kind: "checking", title: "Checking phone connection" };
  if (options.state !== "connected") return { kind: "server", title: options.state === "connecting" ? "Connecting to Music Assistant" : "Music Assistant server unavailable" };
  if (options.phonePlayerId && options.selectedPlayerId === options.phonePlayerId && !options.playerAvailable) {
    return { kind: "audio", title: "Phone audio player unavailable" };
  }
  if (!options.playerAvailable) return { kind: "player", title: options.selectedPlayerId ? "Selected player unavailable" : "Select a player" };
  return { kind: "ready", title: "Connected" };
}

export function pairedPhones(value: unknown): PairedPhone[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const phones = new Map<string, PairedPhone>();
  for (const [key, raw] of Object.entries(value)) {
    if (!raw || typeof raw !== "object") continue;
    const device = raw as { mac?: unknown; name?: unknown };
    const mac = typeof device.mac === "string" ? device.mac : key;
    if (!/^(?:[\da-f]{2}:){5}[\da-f]{2}$/i.test(mac)) continue;
    const id = mac.toUpperCase();
    phones.set(id, { id, name: typeof device.name === "string" && device.name.trim() ? device.name.trim() : "Paired device" });
  }
  return [...phones.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export async function openPhoneConnection(onPhones: (phones: PairedPhone[]) => void): Promise<PhoneConnectionControl> {
  const { BridgethingClient } = await import("@bridgething/client");
  const client = new BridgethingClient();
  let closed = false;
  let revision = 0;
  let phones: PairedPhone[] = [];
  let flight: Promise<void> | undefined;
  const adopt = (value: unknown) => {
    if (closed) return;
    phones = pairedPhones(value);
    onPhones(phones);
  };
  const off = client.bluetooth.onPairedDevices(value => { revision += 1; adopt(value); });
  return {
    refresh: () => {
      if (closed) return Promise.reject(new Error("Phone picker is closed"));
      if (flight) return flight;
      const epoch = revision;
      const run = async () => {
        const result = await client.bluetooth.list({ timeoutMs: 4000 });
        if (closed) return;
        if (!result.ok) throw new Error("Unable to load paired phones");
        if (revision === epoch) adopt(result.response);
      };
      flight = run();
      const clear = () => { flight = undefined; };
      void flight.then(clear, clear);
      return flight;
    },
    connect: async id => {
      if (closed || !phones.some(phone => phone.id === id)) throw new Error("Select a currently paired phone");
      // A command acknowledgement does not mean the companion channel is ready.
      await client.bluetooth.connect({ mac: id });
    },
    close: () => { closed = true; revision += 1; off(); client.close(); },
  };
}
