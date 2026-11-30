import { describe, expect, it, vi } from "vitest";
import { MassClient, UnsupportedCommandError } from "./MassClient";

function setup() {
  const client = new MassClient();
  const command = vi.spyOn(client, "command").mockResolvedValue({ sessions: [] });
  const play = vi.spyOn(client, "nativePlayerCommand").mockResolvedValue(undefined);
  return { client, command, play };
}

describe("AI Radio playback compatibility", () => {
  it("keeps the stable start command and selected player", async () => {
    const { client, command, play } = setup();
    expect(await client.startAiRadio("blues", "move", "move-queue")).toBe(true);
    expect(command.mock.calls).toEqual([
      ["ai_radio/status"],
      ["ai_radio/start", { station_id: "blues", player_id_override: "move" }],
    ]);
    expect(play).not.toHaveBeenCalled();
  });

  it("preserves switch confirmation and stops running legacy sessions only after confirmation", async () => {
    const { client, command, play } = setup();
    command.mockResolvedValue({ sessions: [
      { session_id: "live", status: "running" }, { session_id: "past", status: "finished" },
    ] });
    expect(await client.startAiRadio("blues", "move", "queue")).toBe(false);
    expect(command).toHaveBeenCalledOnce();
    command.mockClear();
    expect(await client.startAiRadio("blues", "move", "queue", true)).toBe(true);
    expect(command.mock.calls).toEqual([
      ["ai_radio/status"], ["ai_radio/stop", { session_id: "live" }],
      ["ai_radio/start", { station_id: "blues", player_id_override: "move" }],
    ]);
    expect(play).not.toHaveBeenCalled();
  });

  it("uses normal radio playback only when the server explicitly rejects the read-only legacy command", async () => {
    const { client, command, play } = setup();
    command.mockRejectedValueOnce(new UnsupportedCommandError("Invalid command"));
    command.mockResolvedValueOnce([{ id: "blues" }]);
    expect(await client.startAiRadio("blues", "move", "leader-queue")).toBe(true);
    expect(command.mock.calls).toEqual([["ai_radio/status"], ["ai_radio/stations/list"]]);
    expect(play.mock.calls).toEqual([["player_queues/play_media", {
      queue_id: "leader-queue", media: "ai_radio://radio/blues", media_type: "radio", option: "replace",
    }]]);
  });

  it.each(["timeout", "Permission denied", "HTTP 400", "Invalid command"])("never guesses a playback method after %s", async message => {
    const { client, command, play } = setup();
    command.mockRejectedValueOnce(new Error(message));
    await expect(client.startAiRadio("blues", "move", "queue")).rejects.toThrow(message);
    expect(command).toHaveBeenCalledOnce();
    expect(play).not.toHaveBeenCalled();
  });

  it("does not play a deleted show or guess when the provider is absent", async () => {
    const { client, command, play } = setup();
    command.mockRejectedValueOnce(new UnsupportedCommandError("Invalid command"));
    command.mockResolvedValueOnce([]);
    await expect(client.startAiRadio("blues", "move", "queue")).rejects.toThrow("no longer available");
    expect(play).not.toHaveBeenCalled();
    command.mockRejectedValue(new UnsupportedCommandError("provider unavailable"));
    await expect(client.startAiRadio("blues", "move", "queue")).rejects.toThrow("provider unavailable");
    expect(play).not.toHaveBeenCalled();
  });

  it.each(["start", "stop"])("never changes playback methods after an ambiguous legacy %s failure", async action => {
    const { client, command, play } = setup();
    command.mockResolvedValueOnce({ sessions: action === "stop" ? [{ session_id: "live", status: "running" }] : [] });
    command.mockRejectedValueOnce(new UnsupportedCommandError("Unconfirmed write"));
    await expect(client.startAiRadio("blues", "move", "queue", true)).rejects.toThrow("Unconfirmed write");
    expect(command).toHaveBeenCalledTimes(2);
    expect(play).not.toHaveBeenCalled();
  });

  it("does not replay a modern play failure through the legacy path", async () => {
    const { client, command, play } = setup();
    command.mockRejectedValueOnce(new UnsupportedCommandError("Invalid command"));
    command.mockResolvedValueOnce([{ id: "blues" }]);
    play.mockRejectedValue(new Error("Acknowledgement lost"));
    await expect(client.startAiRadio("blues", "move", "queue")).rejects.toThrow("Acknowledgement lost");
    expect(play).toHaveBeenCalledOnce();
    expect(command).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, {}, { sessions: null }, { sessions: [null] }, { sessions: [{ status: "running" }] }])(
    "rejects malformed legacy status without changing playback: %j", async status => {
      const { client, command, play } = setup();
      command.mockResolvedValueOnce(status);
      await expect(client.startAiRadio("blues", "move", "queue")).rejects.toThrow("invalid AI Radio status");
      expect(command).toHaveBeenCalledOnce();
      expect(play).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])("does not send playback after the connection changes during mode detection, modern=%s", async modern => {
    const { client, command, play } = setup();
    command.mockImplementationOnce(async () => {
      client.disconnect();
      if (modern) throw new UnsupportedCommandError("Invalid command");
      return { sessions: [] };
    });
    await expect(client.startAiRadio("blues", "move", "queue")).rejects.toThrow("connection changed");
    expect(command).toHaveBeenCalledOnce();
    expect(play).not.toHaveBeenCalled();
  });

  it("does not send playback after a connection change while verifying the newer show list", async () => {
    const { client, command, play } = setup();
    command.mockRejectedValueOnce(new UnsupportedCommandError("Invalid command"));
    command.mockImplementationOnce(async () => { client.disconnect(); return [{ id: "blues" }]; });
    await expect(client.startAiRadio("blues", "move", "queue")).rejects.toThrow("connection changed");
    expect(play).not.toHaveBeenCalled();
  });
});
