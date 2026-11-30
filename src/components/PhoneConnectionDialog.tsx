import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ArrowLeft, Bluetooth, Check, ChevronRight, LoaderCircle, RefreshCw, Smartphone } from "lucide-react";
import { openPhoneConnection, type PairedPhone, type PhoneConnectionControl, type RecoveryStatus } from "../lib/phoneConnection";
import type { ConnectionState } from "../types";

export type PhonePickerHandle = { move: (delta: number) => void; select: () => void };
export const PHONE_CONNECT_TIMEOUT_MS = 75_000;

export const PhoneConnectionDialog = forwardRef<PhonePickerHandle, {
  gateway?: boolean; state: ConnectionState; status: RecoveryStatus;
  initialPrompt?: boolean;
  onClose: () => void; onRetry: () => void; onPlayers: () => void;
}>(function PhoneConnectionDialog({ gateway, state, status, initialPrompt = false, onClose, onRetry, onPlayers }, ref) {
  const [showPrompt, setShowPrompt] = useState(initialPrompt);
  const [phones, setPhones] = useState<PairedPhone[]>([]);
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const control = useRef<PhoneConnectionControl | undefined>(undefined);
  const busy = useRef(false);
  const mounted = useRef(true);
  const dialog = useRef<HTMLDivElement>(null);
  const complete = useRef(onClose);
  complete.current = onClose;

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const previous = document.activeElement;
    dialog.current?.focus();
    void openPhoneConnection(next => {
      if (cancelled) return;
      setPhones(next);
      setSelected(current => next.some(phone => phone.id === current) ? current : next[0]?.id || "");
    }).then(async next => {
      if (cancelled) { next.close(); return; }
      control.current = next;
      try { await next.refresh(); }
      catch { if (!cancelled) setError("Unable to load paired phones. Try refreshing."); }
      finally { if (!cancelled) setLoading(false); }
    }).catch(() => {
      if (!cancelled) { setLoading(false); setError("BridgeThing phone controls are unavailable"); }
    });
    return () => {
      mounted.current = false;
      cancelled = true;
      control.current?.close();
      control.current = undefined;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  useEffect(() => {
    if (!pending || gateway === true) return;
    const timer = window.setTimeout(() => {
      busy.current = false;
      setPending("");
      setError("No companion connection. In BridgeThing on the phone, select this Car Thing and tap Connect.");
    }, PHONE_CONNECT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [pending, gateway]);

  useEffect(() => {
    if ((pending || initialPrompt) && gateway === true && status.kind === "ready") complete.current();
    if (gateway === true) setShowPrompt(false);
  }, [pending, initialPrompt, gateway, status.kind]);

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>(".phone-picker-row.selected")?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);

  const connect = async (id: string) => {
    if (!control.current || busy.current || gateway === true || loading) return;
    busy.current = true;
    setSelected(id);
    setPending(id);
    setError("");
    try { await control.current.connect(id); }
    catch {
      if (mounted.current) { busy.current = false; setPending(""); setError("Unable to request phone connection. Try again."); }
    }
  };
  const refresh = async () => {
    if (!control.current || busy.current || loading) return;
    setLoading(true);
    setError("");
    try { await control.current.refresh(); }
    catch { if (mounted.current) setError("Unable to load paired phones. Try refreshing."); }
    finally { if (mounted.current) setLoading(false); }
  };
  useImperativeHandle(ref, () => ({
    move: delta => {
      if (showPrompt || pending || loading || !phones.length) return;
      const index = Math.max(0, phones.findIndex(phone => phone.id === selected));
      setSelected(phones[Math.max(0, Math.min(phones.length - 1, index + delta))].id);
    },
    select: () => {
      if (showPrompt) setShowPrompt(false);
      else if (status.kind === "ready") onClose();
      else if (gateway === true && (status.kind === "audio" || status.kind === "player")) onPlayers();
      else if (gateway === true && state !== "connecting") onRetry();
      else if (selected) void connect(selected);
    },
  }));
  return <div className={`phone-picker-backdrop${showPrompt ? " phone-picker-prompt" : ""}${gateway === false ? " phone-picker-offline" : ""}`}>
    <div ref={dialog} className="phone-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="phone-picker-title" tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== "Tab") return;
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        const first = items[0], last = items[items.length - 1];
        if (!first) return;
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus(); }
      }}>
      <header><h2 id="phone-picker-title">{showPrompt ? "Phone disconnected" : "Phone connection"}</h2><button aria-label="Close phone connection" title="Back" onClick={onClose}><ArrowLeft /></button></header>
      {showPrompt ? <div className="phone-disconnect-prompt">
        <p>Waiting for the BridgeThing companion.</p>
        <button onClick={() => setShowPrompt(false)}>Go to phone list</button>
      </div> : <>
      <div className="connection-stages" role="status">
        <span data-ready={gateway === true}><b>Phone</b>{gateway === true ? <Check size={16} /> : pending ? <LoaderCircle size={16} className="spin" /> : <Bluetooth size={16} />}</span>
        <span data-ready={state === "connected"}><b>MA server</b>{state === "connected" ? <Check size={16} /> : state === "connecting" ? <LoaderCircle size={16} className="spin" /> : "Waiting"}</span>
        <span data-ready={status.kind === "ready"}><b>Player</b>{status.kind === "ready" ? <Check size={16} /> : status.kind === "audio" || status.kind === "player" ? "Unavailable" : "Waiting"}</span>
      </div>
      <div className="phone-picker-status" role="status">{status.title}</div>
      {gateway !== true && <div className="phone-picker-list">
        {loading ? <div className="phone-picker-empty"><LoaderCircle className="spin" /> Loading paired phones</div> : !phones.length ? <div className="phone-picker-empty">No paired phones. Pair a phone in BridgeThing Bluetooth settings.</div> : phones.map(phone =>
          <button key={phone.id} className={`phone-picker-row${selected === phone.id ? " selected" : ""}`} aria-label={`Connect ${phone.name}`} aria-pressed={selected === phone.id} disabled={!!pending} onClick={() => void connect(phone.id)}>
            <Smartphone size={28} /><span><strong>{phone.name}</strong><small>{pending === phone.id ? "Connecting..." : "Not connected"}</small></span>{pending === phone.id ? <LoaderCircle className="spin" /> : <ChevronRight />}
          </button>)}
      </div>}
      {pending && gateway !== true && <p className="phone-picker-wait" role="status">Waiting for BridgeThing companion</p>}
      {status.kind === "audio" && <p className="phone-picker-wait">The selected phone player is not available in MA. Check the phone audio app.</p>}
      {error && <div className="phone-picker-error" role="alert">{error}</div>}
      <footer>
        {gateway !== true && <button title="Refresh paired phones" aria-label="Refresh paired phones" disabled={loading || !!pending} onClick={() => void refresh()}><RefreshCw size={20} /></button>}
        {gateway === true && status.kind === "server" && <button disabled={state === "connecting"} onClick={onRetry}><RefreshCw size={18} /> Retry MA</button>}
        {(status.kind === "audio" || status.kind === "player") && <button onClick={onPlayers}><Smartphone size={18} /> Players</button>}
        <button onClick={onClose}>{status.kind === "ready" ? "Done" : "Close"}</button>
      </footer>
      </>}
    </div>
  </div>;
});
