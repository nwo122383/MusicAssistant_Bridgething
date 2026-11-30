import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MassClient } from "./MassClient";
import { BridgethingClient } from "@bridgething/client";

const bridge = vi.hoisted(() => ({ fetch: vi.fn(), close: vi.fn() }));
vi.mock("@bridgething/client", () => ({ BridgethingClient: class {
  net = { fetch: bridge.fetch };
  close = bridge.close;
} }));

function setup() {
  const client = new MassClient();
  const internals = client as unknown as {
    haBaseUrl: string; haIngress: unknown;
    haRequest: ReturnType<typeof vi.fn>;
    haMassCommand: (name: string) => Promise<unknown>;
    ensureHaIngress: () => Promise<unknown>;
  };
  internals.haBaseUrl = "https://ha.example.invalid";
  internals.haRequest = vi.fn(async (type: string, args?: Record<string, string>) => {
    if (type === "get_panels") return { ma: { title: "Music Assistant", config: { addon: "test-addon" } } };
    if (args?.endpoint.endsWith("/info")) return { ingress_url: "/api/hassio_ingress/test-addon" };
    return { session: "test-session" };
  });
  return { client, internals, command: internals.haMassCommand.bind(client) };
}
afterEach(() => vi.useRealTimers());
beforeEach(async () => {
  await import("@bridgething/client");
  expect(new BridgethingClient().net.fetch).toBe(bridge.fetch);
  vi.clearAllMocks();
  bridge.fetch.mockResolvedValue({ ok: true, response: { response: { status: 200, body: new TextEncoder().encode("{}") } } });
});

describe("HA ingress connection lifecycle", () => {
  it.each(["players/get", "players/all", "player_queues/get", "player_queues/all", "player_queues/items"])("retries one failed companion status read: %s", async name => {
    vi.useFakeTimers();
    const { command } = setup();
    bridge.fetch.mockResolvedValueOnce({ ok: false });
    const result = command(name);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toEqual({});
    expect(bridge.fetch).toHaveBeenCalledTimes(2);
    expect(bridge.close).toHaveBeenCalledTimes(2);
    expect(bridge.fetch.mock.calls.map(([request]) => JSON.parse(new TextDecoder().decode(request.request.body)).command)).toEqual([name, name]);
  });

  it("bounds a failed status read to two attempts", async () => {
    vi.useFakeTimers();
    const { command } = setup();
    bridge.fetch.mockResolvedValue({ ok: false });
    const expected = expect(command("players/get")).rejects.toThrow("request failed");
    await vi.runAllTimersAsync();
    await expected;
    expect(bridge.fetch).toHaveBeenCalledTimes(2);
  });

  it.each(["players/cmd/play", "players/cmd/next", "players/cmd/volume_set", "player_queues/play_media", "player_queues/play_index", "players/cmd/set_members", "ai_radio/start"])("never replays an ambiguous action: %s", async name => {
    const { command } = setup();
    bridge.fetch.mockResolvedValueOnce({ ok: false });
    await expect(command(name)).rejects.toThrow("request failed");
    expect(bridge.fetch).toHaveBeenCalledOnce();
  });

  it("does not retry a status read after the connection changes during backoff", async () => {
    vi.useFakeTimers();
    const { client, command } = setup();
    bridge.fetch.mockResolvedValueOnce({ ok: false });
    const result = command("players/get");
    const expected = expect(result).rejects.toThrow("connection changed");
    await vi.advanceTimersByTimeAsync(0);
    expect(bridge.fetch).toHaveBeenCalledOnce();
    client.disconnect();
    await vi.runAllTimersAsync();
    await expected;
    expect(bridge.fetch).toHaveBeenCalledOnce();
  });

  it.each([400, 401, 403, 404, 500])("does not retry an explicit server response (%s)", async status => {
    const { command } = setup();
    bridge.fetch.mockResolvedValueOnce({ ok: true, response: { response: { status, body: new Uint8Array() } } });
    await expect(command("players/get")).rejects.toThrow();
    expect(bridge.fetch).toHaveBeenCalledOnce();
  });

  it("shares session renewal between concurrent MA requests", async () => {
    const { internals, command } = setup();
    const [first, second] = await Promise.all([internals.ensureHaIngress(), internals.ensureHaIngress()]);
    expect(first).toBe(second);
    expect(internals.haRequest).toHaveBeenCalledTimes(3);
    await command("players/all");
    await command("player_queues/all");
    expect(bridge.fetch).toHaveBeenCalledTimes(2);
    await command("info");
    expect(internals.haRequest).toHaveBeenCalledTimes(3);
  });

  it("retries discovery after a failed session renewal", async () => {
    const { internals, command } = setup();
    internals.haRequest.mockRejectedValueOnce(new Error("temporary failure"));
    await expect(command("info")).rejects.toThrow("temporary failure");
    await expect(command("info")).resolves.toEqual({});
    expect(bridge.fetch).toHaveBeenCalledOnce();
  });

  it("does not continue session discovery on a replacement socket", async () => {
    const { client, internals, command } = setup();
    internals.haRequest.mockImplementationOnce(async () => {
      client.disconnect();
      return { ma: { title: "Music Assistant", config: { addon: "test-addon" } } };
    });
    await expect(command("info")).rejects.toThrow("connection changed");
    expect(internals.haRequest).toHaveBeenCalledOnce();
    expect(internals.haIngress).toBeUndefined();
    expect(bridge.fetch).not.toHaveBeenCalled();
  });

  it("does not restore a session after disconnect during renewal", async () => {
    const { client, internals, command } = setup();
    const request = internals.haRequest.getMockImplementation() as (type: string, args?: Record<string, string>) => Promise<unknown>;
    internals.haRequest.mockImplementation(async (type: string, args?: Record<string, string>) => {
      if (args?.endpoint === "/ingress/session") client.disconnect();
      return request(type, args);
    });
    await expect(command("info")).rejects.toThrow("connection changed");
    expect(internals.haIngress).toBeUndefined();
    expect(bridge.fetch).not.toHaveBeenCalled();
  });

  it("discards an old HTTP result without clearing the replacement session", async () => {
    const { client, internals, command } = setup();
    const replacement = { url: "new", session: "new", expires: Date.now() + 60_000 };
    bridge.fetch.mockImplementationOnce(async () => {
      client.disconnect();
      internals.haIngress = replacement;
      return { ok: true, response: { response: { status: 401, body: new Uint8Array() } } };
    });
    await expect(command("info")).rejects.toThrow("connection changed");
    expect(internals.haIngress).toBe(replacement);
    expect(bridge.close).toHaveBeenCalledOnce();
  });

  it("renews an invalid ingress session on the next request, without replaying commands", async () => {
    const { internals, command } = setup();
    bridge.fetch.mockResolvedValueOnce({ ok: true, response: { response: { status: 401, body: new Uint8Array() } } });
    await expect(command("players/cmd/play")).rejects.toThrow("401");
    expect(bridge.fetch).toHaveBeenCalledOnce();
    expect(internals.haIngress).toBeUndefined();
    await command("info");
    expect(internals.haRequest).toHaveBeenCalledTimes(6);
    expect(bridge.fetch).toHaveBeenCalledTimes(2);
  });
});
