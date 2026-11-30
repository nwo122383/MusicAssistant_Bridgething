import { createRef } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PhoneConnectionDialog, PHONE_CONNECT_TIMEOUT_MS, type PhonePickerHandle } from "./PhoneConnectionDialog";
import type { PairedPhone, RecoveryStatus } from "../lib/phoneConnection";

const bridge = vi.hoisted(() => ({ refresh: vi.fn(), connect: vi.fn(), close: vi.fn(), changed: (_phones: PairedPhone[]) => {} }));
vi.mock("../lib/phoneConnection", () => ({ openPhoneConnection: async (handler: typeof bridge.changed) => {
  bridge.changed = handler;
  return { refresh: bridge.refresh, connect: bridge.connect, close: bridge.close };
} }));
const phones = [{ id: "AA:BB:CC:DD:EE:01", name: "Pixel 10" }, { id: "AA:BB:CC:DD:EE:02", name: "Pixel 6" }];
const status: RecoveryStatus = { kind: "phone", title: "Phone disconnected" };
const flush = async () => { await act(async () => { await Promise.resolve(); }); };
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  bridge.refresh.mockImplementation(async () => { bridge.changed(phones); });
  bridge.connect.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
function setup() {
  const ref = createRef<PhonePickerHandle>();
  const props = { gateway: false, state: "error" as "error" | "connected", status, onClose: vi.fn(), onRetry: vi.fn(), onPlayers: vi.fn() };
  const view = render(<PhoneConnectionDialog ref={ref} {...props} />);
  return { ref, props, ...view };
}

describe("phone connection dialog", () => {
  it("supports dial selection and touch without automatically picking a phone or duplicating requests", async () => {
    const { ref } = setup(); await flush();
    expect(bridge.connect).not.toHaveBeenCalled();
    act(() => ref.current!.move(1));
    expect(screen.getByRole("button", { name: "Connect Pixel 6" }).getAttribute("aria-pressed")).toBe("true");
    act(() => { ref.current!.select(); ref.current!.select(); });
    await flush();
    expect(bridge.connect).toHaveBeenCalledExactlyOnceWith(phones[1].id);
    expect(screen.getByText("Waiting for BridgeThing companion")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Connect Pixel/ }).every(button => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it("does not close on a command acknowledgement, but closes after the phone and MA are ready", async () => {
    const { props, rerender } = setup(); await flush();
    fireEvent.click(screen.getByRole("button", { name: "Connect Pixel 10" })); await flush();
    expect(props.onClose).not.toHaveBeenCalled();
    rerender(<PhoneConnectionDialog {...props} gateway={true} />);
    expect(props.onClose).not.toHaveBeenCalled();
    rerender(<PhoneConnectionDialog {...props} gateway={true} state="connected" status={{ kind: "ready", title: "Connected" }} />);
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it("allows a bounded user retry without repeatedly sending Bluetooth commands", async () => {
    setup(); await flush();
    fireEvent.click(screen.getByRole("button", { name: "Connect Pixel 10" })); await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(PHONE_CONNECT_TIMEOUT_MS - 20_000); });
    expect(screen.getByRole("alert").textContent).toContain("No companion connection");
    expect(bridge.connect).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Connect Pixel 10" })); await flush();
    expect(bridge.connect).toHaveBeenCalledTimes(2);
  });

  it("shows list errors and refreshes without any connection request", async () => {
    bridge.refresh.mockRejectedValueOnce(new Error("offline"));
    setup(); await flush();
    expect(screen.getByRole("alert").textContent).toContain("load paired phones");
    fireEvent.click(screen.getByRole("button", { name: "Refresh paired phones" })); await flush();
    expect(screen.getByRole("button", { name: "Connect Pixel 10" })).toBeTruthy();
    expect(bridge.connect).not.toHaveBeenCalled();
  });

  it("keeps missing phone audio separate from server reconnection", async () => {
    const { ref, props, rerender } = setup(); await flush();
    rerender(<PhoneConnectionDialog ref={ref} {...props} gateway={true} state="connected" status={{ kind: "audio", title: "Phone audio player unavailable" }} />);
    act(() => ref.current!.select());
    expect(props.onPlayers).toHaveBeenCalledOnce();
    expect(props.onRetry).not.toHaveBeenCalled();
    expect(bridge.connect).not.toHaveBeenCalled();
  });

  it("releases the local SDK and timeout on unmount", async () => {
    const { unmount, props } = setup(); await flush();
    fireEvent.click(screen.getByRole("button", { name: "Connect Pixel 10" })); await flush();
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(bridge.close).toHaveBeenCalledOnce();
    expect(bridge.connect).toHaveBeenCalledOnce();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it("opens the paired-phone list from the disconnected prompt without sending a connect command", async () => {
    const ref = createRef<PhonePickerHandle>();
    render(<PhoneConnectionDialog ref={ref} gateway={false} state="error" status={status} initialPrompt onClose={vi.fn()} onRetry={vi.fn()} onPlayers={vi.fn()} />);
    await flush();
    expect(screen.queryByRole("button", { name: "Connect Pixel 10" })).toBeNull();
    act(() => ref.current!.select());
    expect(screen.getByRole("button", { name: "Connect Pixel 10" })).toBeTruthy();
    expect(bridge.connect).not.toHaveBeenCalled();
  });
});
