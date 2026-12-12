import React from 'react';

export type ActiveTab =
  | 'records'
  | 'intelligence'
  | 'neural'
  | 'pipeline'
  | 'python'
  | 'guide';

interface HeaderProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenAddModal: () => void;
}

const NAV_ITEMS: { id: ActiveTab; label: string }[] = [
  { id: 'records', label: 'السجلات' },
  { id: 'intelligence', label: 'المحادثة والتحليل (Chat)' },
  { id: 'neural', label: 'العمليات العصبية' },
  { id: 'pipeline', label: 'خط الأنابيب' },
  { id: 'python', label: 'كود Python' },
  { id: 'guide', label: 'التشغيل والسحابة' },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  onOpenAddModal,
}) => {
  return (
    <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('records')}
          className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 rounded"
        >
          Nexus
        </button>

        {/* Zone 3 (mobile-first order on narrow viewports, end on desktop) */}
        <div className="shrink-0 lg:order-3">
          <button
            type="button"
            onClick={onOpenAddModal}
            className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-slate-900"
          >
            إضافة سجل
          </button>
        </div>

        {/* Zone 2: Always-visible Wrapped Navigation Links */}
        <nav
          aria-label="التنقل الرئيسي"
          className="w-full lg:w-auto lg:order-2 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-100 pt-2 lg:border-t-0 lg:pt-0"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`py-1.5 text-sm font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  isActive
                    ? 'border-slate-900 text-slate-900'
                    : 'border-transparent text-slate-500 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
