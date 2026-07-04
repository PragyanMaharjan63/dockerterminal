"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "xterm";
import { FitAddon } from "xterm-addon-fit";
import "xterm/css/xterm.css";

type ConnectionStatus =
  | "checking-auth"
  | "locked"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  "checking-auth": "Checking session…",
  locked: "Locked",
  connecting: "Connecting",
  connected: "Connected",
  disconnected: "Disconnected",
  error: "Connection error",
};

const STATUS_DOT: Record<ConnectionStatus, string> = {
  "checking-auth": "bg-slate-500",
  locked: "bg-slate-500",
  connecting: "bg-amber-400 animate-pulse",
  connected: "bg-emerald-400",
  disconnected: "bg-rose-500",
  error: "bg-rose-500",
};

/** Builds the same-origin terminal WebSocket URL from the current browser location. */
function buildSocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/api/terminal`;
}

export default function TerminalWidget() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [status, setStatus] = useState<ConnectionStatus>("checking-auth");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const sendResize = useCallback(() => {
    const term = termRef.current;
    const socket = socketRef.current;
    if (!term || !socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
  }, []);

  const fit = useCallback(() => {
    const fitAddon = fitAddonRef.current;
    if (!fitAddon) return;
    try {
      fitAddon.fit();
      sendResize();
    } catch {
      // container not yet measurable; ignore, next resize/observer tick will retry
    }
  }, [sendResize]);

  const connect = useCallback(() => {
    if (!termRef.current) return;
    if (
      socketRef.current &&
      (socketRef.current.readyState === WebSocket.OPEN ||
        socketRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    setStatus("connecting");
    const socket = new WebSocket(buildSocketUrl());
    socketRef.current = socket;

    socket.onopen = () => {
      setStatus("connected");
      termRef.current?.focus();
      fit();
    };

    socket.onmessage = (event) => {
      termRef.current?.write(typeof event.data === "string" ? event.data : "");
    };

    socket.onclose = async () => {
      // The gateway rejects the upgrade outright when the session cookie is
      // missing/expired, so a close right after connecting may mean the
      // session died. Re-check rather than guessing from the close code
      // (browsers normalize most WS handshake failures to code 1006).
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        const data = await res.json();
        setStatus(data.authenticated ? "disconnected" : "locked");
      } catch {
        setStatus("disconnected");
      }
    };

    socket.onerror = () => {
      setStatus("error");
    };
  }, [fit]);

  const disconnectSocket = useCallback(() => {
    socketRef.current?.close();
    socketRef.current = null;
  }, []);

  const handleReconnect = useCallback(() => {
    disconnectSocket();
    connect();
  }, [connect, disconnectSocket]);

  const handleClear = useCallback(() => {
    termRef.current?.clear();
  }, []);

  // Check session, then initialize xterm once.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        setStatus(data.authenticated ? "connecting" : "locked");
      } catch {
        if (!cancelled) setStatus("locked");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Mount xterm.js exactly once the container exists.
  useEffect(() => {
    if (!containerRef.current || termRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: 14,
      lineHeight: 1.2,
      convertEol: true,
      scrollback: 5000,
      theme: {
        background: "#000000",
        foreground: "#d1f7d1",
        cursor: "#39ff14",
        selectionBackground: "rgba(57, 255, 20, 0.25)",
        black: "#000000",
        green: "#39ff14",
        brightGreen: "#66ff66",
      },
    });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);

    termRef.current = term;
    fitAddonRef.current = fitAddon;

    term.onData((data) => {
      const socket = socketRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: "input", data }));
      }
    });

    fit();

    const resizeObserver = new ResizeObserver(() => fit());
    resizeObserver.observe(containerRef.current);
    window.addEventListener("resize", fit);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", fit);
      term.dispose();
      termRef.current = null;
    };
  }, [fit]);

  // Once authenticated (status transitions out of checking/locked), connect the socket.
  useEffect(() => {
    if (status === "connecting" && !socketRef.current) {
      connect();
    }
  }, [status, connect]);

  useEffect(() => {
    return () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      socketRef.current?.close();
    };
  }, []);

  const handleUnlock = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      setAuthBusy(true);
      setAuthError(null);
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          setAuthError(data.error || "Incorrect password");
          return;
        }
        setPassword("");
        setStatus("connecting");
      } catch {
        setAuthError("Could not reach the server");
      } finally {
        setAuthBusy(false);
      }
    },
    [password]
  );

  const showReconnect = status === "disconnected" || status === "error";
  const showLoginForm = status === "locked";

  return (
    <div className="w-full max-w-[900px] mx-auto text-left">
      <div className="rounded-xl overflow-hidden border border-white/10 bg-[#0b0b0b] shadow-terminal">
        {/* Title bar */}
        <div className="flex items-center justify-between px-4 py-2.5 bg-[#161616] border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="flex gap-1.5">
              <span className="w-3 h-3 rounded-full bg-[#ff5f56]" />
              <span className="w-3 h-3 rounded-full bg-[#ffbd2e]" />
              <span className="w-3 h-3 rounded-full bg-[#27c93f]" />
            </div>
            <span className="text-xs sm:text-sm text-slate-300 font-medium">
              Ubuntu Terminal
            </span>
          </div>
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-xs text-slate-300">
              <span className={`w-2 h-2 rounded-full ${STATUS_DOT[status]}`} />
              {STATUS_LABEL[status]}
            </span>
            <div className="hidden sm:flex items-center gap-2">
              {showReconnect && (
                <button
                  onClick={handleReconnect}
                  className="text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-slate-200 transition-colors"
                >
                  Reconnect
                </button>
              )}
              <button
                onClick={handleClear}
                disabled={status !== "connected"}
                className="text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:hover:bg-white/10 text-slate-200 transition-colors"
              >
                Clear
              </button>
            </div>
          </div>
        </div>

        {/* Mobile action row */}
        <div className="flex sm:hidden items-center gap-2 px-4 py-2 bg-[#111111] border-b border-white/10">
          {showReconnect && (
            <button
              onClick={handleReconnect}
              className="text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-slate-200"
            >
              Reconnect
            </button>
          )}
          <button
            onClick={handleClear}
            disabled={status !== "connected"}
            className="text-xs px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 disabled:opacity-40 text-slate-200"
          >
            Clear
          </button>
        </div>

        {/* Body */}
        <div className="relative h-[300px] sm:h-[380px] md:h-[420px] bg-black">
          <div
            ref={containerRef}
            className="absolute inset-0 p-3 scrollbar-thin"
            aria-hidden={showLoginForm}
          />

          {showLoginForm && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/90 backdrop-blur-sm px-6">
              <form onSubmit={handleUnlock} className="w-full max-w-xs space-y-3">
                <p className="text-sm text-slate-300 text-center">
                  Sign in to open a live Ubuntu shell
                </p>
                <input
                  type="password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Terminal password"
                  className="w-full rounded-md bg-white/5 border border-white/15 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 outline-none focus:border-emerald-400/60"
                />
                {authError && (
                  <p className="text-xs text-rose-400 text-center">{authError}</p>
                )}
                <button
                  type="submit"
                  disabled={authBusy || password.length === 0}
                  className="w-full rounded-md bg-emerald-500/90 hover:bg-emerald-500 disabled:opacity-50 text-black font-medium text-sm py-2 transition-colors"
                >
                  {authBusy ? "Checking…" : "Unlock terminal"}
                </button>
              </form>
            </div>
          )}

          {status === "checking-auth" && (
            <div className="absolute inset-0 flex items-center justify-center text-slate-500 text-sm">
              Checking session…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
