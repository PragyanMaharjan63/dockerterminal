export default function Navbar() {
  return (
    <header className="w-full border-b border-white/5">
      <nav className="max-w-6xl mx-auto flex items-center justify-between px-6 py-5">
        <span className="text-lg font-semibold tracking-tight text-white">
          workspace<span className="text-emerald-400">.</span>sh
        </span>
        <div className="flex items-center gap-6 text-sm text-slate-300">
          <a href="#about" className="hover:text-white transition-colors">
            About
          </a>
          <a href="#contact" className="hover:text-white transition-colors">
            Contact
          </a>
        </div>
      </nav>
    </header>
  );
}
