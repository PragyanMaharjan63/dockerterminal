"use client";

import dynamic from "next/dynamic";

// xterm.js touches browser globals (`self`, `window`) at import time, so it
// can't be part of the server-rendered/prerendered bundle. `ssr: false` is
// only allowed inside a Client Component, hence this thin wrapper.
const TerminalWidget = dynamic(() => import("@/components/TerminalWidget"), {
  ssr: false,
  loading: () => (
    <div className="w-full max-w-[900px] mx-auto h-[300px] sm:h-[380px] md:h-[420px] rounded-xl border border-white/10 bg-[#0b0b0b] animate-pulse" />
  ),
});

export default TerminalWidget;
