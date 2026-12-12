import React from 'react';
import {
  Activity,
  Award,
  BookOpen,
  Brain,
  Cloud,
  Cpu,
  Database,
  FileCode2,
  FlaskConical,
  GitBranch,
  History,
  LayoutDashboard,
  Menu,
  MessageSquare,
  ScrollText,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { ActiveModelSummary, OsPageId, SystemMetrics } from '../../types/nativeOs';

interface OsSidebarProps {
  activePage: OsPageId;
  onSelectPage: (page: OsPageId) => void;
  activeModel: ActiveModelSummary | null;
  metrics: SystemMetrics | null;
  sseConnected: boolean;
  firestoreConnected: boolean;
  userEmail: string | null;
  signingIn: boolean;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
  mobileOpen: boolean;
  onToggleMobile: () => void;
}

interface NavGroup {
  groupLabel: string;
  items: Array<{ id: OsPageId; label: string; sub: string; icon: React.ReactNode }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    groupLabel: 'النواة والتفاعل',
    items: [
      { id: 'overview', label: 'نظرة عامة', sub: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
      { id: 'chat', label: 'المحادثة المباشرة', sub: 'Direct AI Chat', icon: <MessageSquare className="w-4 h-4" /> },
      { id: 'brain', label: 'الدماغ العصبي الحي', sub: 'Neural Brain', icon: <Brain className="w-4 h-4" /> },
    ],
  },
  {
    groupLabel: 'المعمارية والتدريب',
    items: [
      { id: 'architecture', label: 'معمارية النموذج', sub: 'Architecture', icon: <Cpu className="w-4 h-4" /> },
      { id: 'registry', label: 'إدارة الإصدارات', sub: 'Model Registry', icon: <GitBranch className="w-4 h-4" /> },
      { id: 'training', label: 'استوديو التدريب', sub: 'Training Studio', icon: <Sparkles className="w-4 h-4" /> },
      { id: 'evaluation', label: 'مختبر التقييم', sub: 'Evaluation Lab', icon: <FlaskConical className="w-4 h-4" /> },
      { id: 'quality', label: 'مركز الجودة والمصادر', sub: 'Quality & Citations', icon: <Award className="w-4 h-4" /> },
    ],
  },
  {
    groupLabel: 'البيانات والمعرفة والذاكرة',
    items: [
      { id: 'datasets', label: 'إدارة البيانات العربية', sub: 'Arabic Datasets', icon: <FileCode2 className="w-4 h-4" /> },
      { id: 'etl', label: 'مختبر جلب البيانات', sub: 'ETL 12 Sources', icon: <Activity className="w-4 h-4" /> },
      { id: 'knowledge', label: 'قاعدة المعرفة الدائمة', sub: 'Knowledge & RAG', icon: <BookOpen className="w-4 h-4" /> },
      { id: 'memory', label: 'الذاكرة طويلة الأمد', sub: 'Memory Manager', icon: <History className="w-4 h-4" /> },
    ],
  },
  {
    groupLabel: 'البنية السحابية والأمان',
    items: [
      { id: 'cloud', label: 'الحالة السحابية', sub: 'Google Cloud', icon: <Cloud className="w-4 h-4" /> },
      { id: 'logs', label: 'السجلات والتشخيص', sub: 'System Logs', icon: <ScrollText className="w-4 h-4" /> },
      { id: 'security', label: 'مركز الأمان', sub: 'Security & RBAC', icon: <ShieldCheck className="w-4 h-4" /> },
      { id: 'settings', label: 'الإعدادات والـ Tokenizer', sub: 'Tokenizer & Config', icon: <Settings className="w-4 h-4" /> },
    ],
  },
];

export const OsSidebar: React.FC<OsSidebarProps> = ({
  activePage,
  onSelectPage,
  activeModel,
  metrics,
  sseConnected,
  firestoreConnected,
  userEmail,
  signingIn,
  onGoogleSignIn,
  onGoogleSignOut,
  mobileOpen,
  onToggleMobile,
}) => {
  const sidebarBody = (
    <div className="flex flex-col h-full bg-[#090d18] border-l border-slate-800/90 text-slate-200">
      <div className="px-4 py-4 border-b border-slate-800/90 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm bg-cyan-400 shrink-0" />
            <span className="text-xs font-bold tracking-wide text-white truncate" dir="ltr">
              JUST A HUMAN MODEL
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1 truncate">
            Neural Intelligence OS · Transformer عربي أصلي
          </p>
        </div>
        <button
          type="button"
          onClick={onToggleMobile}
          className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded"
          aria-label="إغلاق القائمة"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Live Model Telemetry Strip */}
      <div className="px-4 py-3 border-b border-slate-800/70 bg-[#070b14] text-[11px] space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">الإصدار النشط</span>
          <span className="font-mono text-cyan-300 font-medium" dir="ltr">
            {activeModel?.version ?? 'loading...'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">المعاملات</span>
          <span className="font-mono text-slate-200 tabular-nums" dir="ltr">
            {activeModel ? activeModel.parameterCount.toLocaleString('en-US') : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">بث الدماغ SSE</span>
          <span className={`font-mono ${sseConnected ? 'text-emerald-400' : 'text-amber-400'}`} dir="ltr">
            {sseConnected ? 'LIVE' : 'CONNECTING'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-400">ذاكرة العملية</span>
          <span className="font-mono text-slate-300 tabular-nums" dir="ltr">
            {metrics ? `${metrics.processRssMb} MB` : '—'}
          </span>
        </div>
      </div>

      {/* 15 OS Pages Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5" aria-label="التنقل الرئيسي">
        {NAV_GROUPS.map((grp) => (
          <div key={grp.groupLabel}>
            <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-500">
              {grp.groupLabel}
            </div>
            <div className="space-y-0.5">
              {grp.items.map((item) => {
                const isActive = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectPage(item.id);
                      if (mobileOpen) onToggleMobile();
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-right transition-colors ${
                      isActive
                        ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30'
                        : 'text-slate-300 hover:bg-slate-800/60 hover:text-white border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={isActive ? 'text-cyan-400' : 'text-slate-400'}>
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{item.label}</div>
                        <div className="text-[10px] text-slate-500 font-mono truncate" dir="ltr">
                          {item.sub}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Firestore One-Time Auth Footer */}
      <div className="p-3 border-t border-slate-800/90 bg-[#070b14] text-xs space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-slate-400">
            <Database className="w-3.5 h-3.5 text-cyan-400" />
            <span className="font-mono text-[11px]" dir="ltr">
              intelligence-core
            </span>
          </div>
          <span
            className={`text-[10px] font-mono ${
              firestoreConnected ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {firestoreConnected ? 'CONNECTED' : 'LOCAL'}
          </span>
        </div>

        {userEmail ? (
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/60">
            <span className="font-mono text-[10px] text-slate-400 truncate" dir="ltr">
              {userEmail}
            </span>
            <button
              type="button"
              onClick={onGoogleSignOut}
              className="text-[11px] text-slate-300 hover:text-white underline shrink-0"
            >
              خروج
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onGoogleSignIn}
            disabled={signingIn}
            className="w-full py-1.5 px-2.5 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded border border-slate-700 disabled:opacity-50 transition-colors"
          >
            {signingIn ? 'جارٍ الربط...' : 'ربط Firestore بحساب Google (مرة واحدة)'}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:block w-72 shrink-0 h-screen sticky top-0">{sidebarBody}</aside>

      {/* Mobile Top Bar + Drawer */}
      <div className="lg:hidden sticky top-0 z-40 bg-[#090d18] border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <button
          type="button"
          onClick={onToggleMobile}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-200 px-2.5 py-1.5 bg-slate-800/80 rounded border border-slate-700"
        >
          <Menu className="w-4 h-4" />
          القائمة (16)
        </button>
        <div className="text-xs font-mono text-cyan-300" dir="ltr">
          {activeModel?.version ?? 'JUST A HUMAN MODEL'}
        </div>
      </div>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-72 max-w-[85vw] h-full">{sidebarBody}</div>
          <div
            className="flex-1 bg-black/60"
            onClick={onToggleMobile}
            aria-hidden="true"
          />
        </div>
      )}
    </>
  );
};
