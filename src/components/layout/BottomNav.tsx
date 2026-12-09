import React from 'react';
import { BookOpen, Clock, Compass, Layers, Settings } from 'lucide-react';

export type NavTab = 'library' | 'recent' | 'explore' | 'collections' | 'settings';

interface BottomNavProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  recentCount?: number;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onTabChange,
  recentCount = 0,
}) => {
  const tabs = [
    {
      id: 'library' as NavTab,
      label: 'Biblioteca',
      icon: BookOpen,
    },
    {
      id: 'recent' as NavTab,
      label: 'En Curso',
      icon: Clock,
      badge: recentCount > 0 ? recentCount : undefined,
    },
    {
      id: 'explore' as NavTab,
      label: 'Explorar',
      icon: Compass,
    },
    {
      id: 'collections' as NavTab,
      label: 'Colecciones',
      icon: Layers,
    },
    {
      id: 'settings' as NavTab,
      label: 'Ajustes',
      icon: Settings,
    },
  ];

  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeTab)
  );
  const tabCount = tabs.length;

  return (
    <nav
      aria-label="Navegación principal"
      className="fixed bottom-[max(0.75rem,calc(env(safe-area-inset-bottom,0px)+0.5rem))] left-0 right-0 z-40 px-2.5 sm:px-4 pointer-events-none flex justify-center"
    >
      <div
        style={{
          backgroundColor: 'var(--nav-pill-bg)',
          borderColor: 'var(--nav-pill-border)',
          boxShadow: 'var(--nav-pill-shadow)',
        }}
        className="pointer-events-auto w-full max-w-md md:max-w-lg relative backdrop-blur-2xl border rounded-full p-1.5 transition-all duration-300"
      >
        {/* Animated Active Sliding Pill */}
        <div
          className="absolute top-1.5 bottom-1.5 rounded-full transition-all duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] z-0"
          style={{
            width: `calc((100% - 12px) / ${tabCount})`,
            left: `calc(6px + ${activeIndex} * ((100% - 12px) / ${tabCount}))`,
            background: 'var(--nav-pill-active-bg)',
            boxShadow: 'var(--nav-pill-active-shadow)',
          }}
        />

        {/* 5 Navigation Tab Buttons */}
        <div className="relative z-10 grid grid-cols-5 w-full h-[52px]">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                onClick={() => onTabChange(tab.id)}
                aria-label={tab.label}
                aria-current={isActive ? 'page' : undefined}
                className="group relative w-full h-full rounded-full flex flex-col items-center justify-center select-none active:scale-95 transition-transform duration-150 focus:outline-none px-0.5"
              >
                <div className="relative flex items-center justify-center">
                  <Icon
                    size={18}
                    style={{
                      color: isActive
                        ? 'var(--nav-pill-active-text)'
                        : 'var(--nav-pill-inactive-icon)',
                    }}
                    className={`transition-colors duration-200 ${
                      isActive ? 'stroke-[2.3]' : 'stroke-[1.8]'
                    }`}
                  />
                  {tab.badge && (
                    <span
                      style={{
                        backgroundColor: isActive
                          ? 'var(--nav-pill-active-text)'
                          : 'var(--accent)',
                        color: isActive
                          ? 'var(--accent)'
                          : 'var(--accent-text)',
                      }}
                      className="absolute -top-1 -right-2 text-[9px] font-bold px-1.5 py-0.2 rounded-full min-w-[15px] text-center border border-black/10 shadow-sm transition-colors duration-200"
                    >
                      {tab.badge}
                    </span>
                  )}
                </div>

                <span
                  style={{
                    color: isActive
                      ? 'var(--nav-pill-active-text)'
                      : 'var(--nav-pill-inactive-text)',
                  }}
                  className={`text-[9.5px] sm:text-[11px] leading-tight mt-0.5 tracking-tight truncate max-w-full transition-colors duration-200 ${
                    isActive ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
