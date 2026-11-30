import { beforeEach, describe, expect, it, vi } from "vitest";
import { openPhoneConnection, pairedPhones, recoveryStatus } from "./phoneConnection";

const bridge = vi.hoisted(() => ({ list: vi.fn(), connect: vi.fn(), close: vi.fn(), off: vi.fn(), changed: (_value: unknown) => {} }));
vi.mock("@bridgething/client", () => ({ BridgethingClient: class {
  bluetooth = { list: bridge.list, connect: bridge.connect,
    onPairedDevices: (handler: typeof bridge.changed) => { bridge.changed = handler; return bridge.off; } };
  close = bridge.close;
} }));
const mac = "AA:BB:CC:DD:EE:01";
const devices = { [mac]: { name: "Pixel 10", mac, type: "android" } };
beforeEach(() => { vi.clearAllMocks(); bridge.list.mockResolvedValue({ ok: true, response: devices }); bridge.connect.mockResolvedValue(undefined); });

describe("paired-phone controls", () => {
  it("normalizes only valid paired entries without logging or retaining addresses in settings", () => {
    expect(pairedPhones({ bad: null, invalid: { mac: "not-a-mac" }, [mac]: { name: " Pixel 10 " }, duplicate: { mac: mac.toLowerCase(), name: "Pixel 10" } })).toEqual([{ id: mac, name: "Pixel 10" }]);
    expect(pairedPhones([])).toEqual([]);
  });

  it("only requests connection to an explicitly selected entry from the current paired list", async () => {
    const changed = vi.fn();
    const control = await openPhoneConnection(changed);
    await expect(control.connect(mac)).rejects.toThrow("paired");
    await control.refresh();
    expect(changed).toHaveBeenLastCalledWith([{ id: mac, name: "Pixel 10" }]);
    await control.connect(mac);
    expect(bridge.connect).toHaveBeenCalledExactlyOnceWith({ mac });
    bridge.changed({});
    await expect(control.connect(mac)).rejects.toThrow("paired");
    control.close();
    expect(bridge.close).toHaveBeenCalledOnce();
    expect(bridge.off).toHaveBeenCalledOnce();
    await expect(control.connect(mac)).rejects.toThrow("paired");
  });

  it("shares list requests and ignores old responses after a newer device-list event", async () => {
    let finish!: (value: unknown) => void;
    bridge.list.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const changed = vi.fn();
    const control = await openPhoneConnection(changed);
    const first = control.refresh();
    const second = control.refresh();
    bridge.changed({});
    finish({ ok: true, response: devices });
    await first; await second;
    expect(bridge.list).toHaveBeenCalledOnce();
    expect(changed.mock.calls).toEqual([[[]]]);
    control.close();
  });

  it("discards late results after closing and permits retrying failed refreshes", async () => {
    const changed = vi.fn();
    const control = await openPhoneConnection(changed);
    bridge.list.mockResolvedValueOnce({ ok: false });
    await expect(control.refresh()).rejects.toThrow("load paired phones");
    await control.refresh();
    expect(changed).toHaveBeenCalledOnce();
    let finish!: (value: unknown) => void;
    bridge.list.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const late = control.refresh();
    control.close();
    finish({ ok: true, response: {} });
    await late;
    expect(changed).toHaveBeenCalledOnce();
  });
});

describe("layered connection status", () => {
  const connected = { gatewayRequired: true, gateway: true, state: "connected" as const,
    selectedPlayerId: "phone", phonePlayerId: "phone", playerAvailable: true };
  it("prioritizes a missing phone over cached server or player readiness", () => {
    expect(recoveryStatus({ ...connected, gateway: false }).kind).toBe("phone");
    expect(recoveryStatus({ ...connected, gateway: undefined }).kind).toBe("checking");
  });
  it("separates server connection from phone audio availability", () => {
    expect(recoveryStatus({ ...connected, state: "error", playerAvailable: false }).kind).toBe("server");
    expect(recoveryStatus({ ...connected, playerAvailable: false }).kind).toBe("audio");
    expect(recoveryStatus(connected).kind).toBe("ready");
  });
  it("does not require the phone for direct connections or claim a home speaker is the phone player", () => {
    expect(recoveryStatus({ ...connected, gatewayRequired: false, gateway: false }).kind).toBe("ready");
    expect(recoveryStatus({ ...connected, selectedPlayerId: "move", playerAvailable: false }).kind).not.toBe("audio");
  });
});
