export type AppNavSection = 'stage' | 'three' | 'svg' | 'video' | 'research';

interface TopBarProps {
  activeSection: AppNavSection;
  userDisplayName: string | null;
  onNavigate: (section: AppNavSection) => void;
  onOpenAccount: () => void;
}

export function TopBar({ activeSection, userDisplayName, onNavigate, onOpenAccount }: TopBarProps) {
  const navItems: Array<{ id: AppNavSection; label: string }> = [
    { id: 'stage', label: 'Persona Stage' },
    { id: 'three', label: '3D Studio' },
    { id: 'svg', label: 'SVG Layers' },
    { id: 'video', label: 'Video Lab' },
    { id: 'research', label: 'Deep Research' },
  ];

  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => onNavigate('stage')}
          className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600 rounded"
        >
          PersonaLab
        </button>

        <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
          {navItems.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-600 ${
                  isActive
                    ? 'text-slate-900 border-sky-600'
                    : 'text-slate-600 border-transparent hover:text-slate-900 hover:border-slate-300'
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
            onClick={onOpenAccount}
            className="px-4 py-2 text-sm font-medium text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
          >
            {userDisplayName ? 'Cloud Library' : 'Sign In'}
          </button>
        </div>
      </div>
    </header>
  );
}
