import Navbar from "@/components/Navbar";
import TerminalWidget from "@/components/TerminalWidgetLoader";

export default function HomePage() {
  return (
    <main className="min-h-screen flex flex-col">
      <Navbar />

      <section className="flex-1 max-w-6xl w-full mx-auto px-6 py-16 md:py-24 flex flex-col items-center text-center gap-10">
        <div className="max-w-2xl space-y-5">
          <h1 className="text-4xl md:text-5xl font-semibold tracking-tight text-white">
            Build, test, and run securely.
          </h1>
          <p className="text-slate-400 text-lg">
            A simple website with a real Ubuntu terminal built right in — spin up a
            shell, run a few commands, and see it execute on an actual Linux
            container behind the scenes.
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <a
              href="#terminal"
              className="rounded-md bg-emerald-500 hover:bg-emerald-400 text-black font-medium px-5 py-2.5 text-sm transition-colors"
            >
              Try the terminal
            </a>
            <a
              href="#about"
              className="rounded-md border border-white/15 hover:border-white/30 text-slate-200 px-5 py-2.5 text-sm transition-colors"
            >
              Learn more
            </a>
          </div>
        </div>

        <div id="terminal" className="w-full scroll-mt-24">
          <TerminalWidget />
        </div>
      </section>

      <section id="about" className="max-w-4xl mx-auto px-6 py-16 text-center space-y-3">
        <h2 className="text-2xl font-semibold text-white">A real shell, not a simulation</h2>
        <p className="text-slate-400">
          The terminal above streams keystrokes over a same-origin WebSocket to a
          backend gateway, which attaches to an interactive Bash session inside an
          isolated, non-root Ubuntu Docker container. Nothing is emulated in the
          browser — every command actually runs on the server.
        </p>
      </section>

      <footer id="contact" className="border-t border-white/5 py-8 text-center text-sm text-slate-500">
        Built with Next.js, xterm.js, and Docker.
      </footer>
    </main>
  );
}
