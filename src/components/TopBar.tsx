import { Download } from 'lucide-react';

export type AppView = 'simulator' | 'dictionary' | 'code' | 'install';

interface TopBarProps {
  activeView: AppView | null;
  onSelectView: (view: AppView) => void;
  onDownloadExtension: () => void;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'simulator', label: 'Simulator' },
  { id: 'dictionary', label: 'Kamus' },
  { id: 'code', label: 'Kode Ekstensi' },
  { id: 'install', label: 'Cara Pasang' },
];

export function TopBar({
  activeView,
  onSelectView,
  onDownloadExtension,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-8">
        <a
          href="/"
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onSelectView('simulator');
          }}
          className="text-xl font-bold tracking-tight text-sky-800 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 rounded"
        >
          Junior<span className="text-orange-500">'</span>s Hints
        </a>

        <nav
          aria-label="Navigasi utama"
          className="hidden md:flex items-center gap-7"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`text-sm font-medium py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-700 ${
                  active
                    ? 'text-sky-800 border-orange-500'
                    : 'text-slate-600 border-transparent hover:text-sky-800 hover:border-sky-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onDownloadExtension}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 active:bg-sky-900 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
          >
            <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Unduh Ekstensi</span>
          </button>
        </div>
      </div>

      {/* Compact mobile navigation strip */}
      <nav
        aria-label="Navigasi seluler"
        className="md:hidden border-t border-slate-100 px-4 py-1.5 flex items-center justify-between gap-2 overflow-x-auto"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`text-xs font-semibold py-1 whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'text-sky-800 underline decoration-orange-500 decoration-2 underline-offset-4' : 'text-slate-600'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
