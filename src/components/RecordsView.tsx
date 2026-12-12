import React, { useMemo, useState } from 'react';
import { Eye, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { NexusRecord, RECORD_STATUSES, RecordStatus } from '../types/nexus';

interface RecordsViewProps {
  records: NexusRecord[];
  loading: boolean;
  onRefresh: () => void;
  onOpenAddModal: () => void;
  onSeedSampleData: () => Promise<void>;
  onUpdateStatus: (recordId: string, nextStatus: RecordStatus) => Promise<void>;
  onDeleteRecord: (recordId: string) => Promise<void>;
}

const STATUS_LABELS: Record<RecordStatus, { label: string; colorClass: string }> = {
  validated: { label: 'موثق · Validated', colorClass: 'text-emerald-700' },
  normalized: { label: 'مُطبّع · Normalized', colorClass: 'text-sky-700' },
  flagged: { label: 'مرصود · Flagged', colorClass: 'text-amber-700' },
  archived: { label: 'مؤرشف · Archived', colorClass: 'text-slate-500' },
};

const CONFIDENCE_LABELS: Record<string, string> = {
  high: 'ثقة عالية',
  medium: 'ثقة متوسطة',
  low: 'ثقة منخفضة',
};

export const RecordsView: React.FC<RecordsViewProps> = ({
  records,
  loading,
  onRefresh,
  onOpenAddModal,
  onSeedSampleData,
  onUpdateStatus,
  onDeleteRecord,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | RecordStatus>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedRecord, setSelectedRecord] = useState<NexusRecord | null>(null);
  const [seeding, setSeeding] = useState(false);

  const uniqueSources = useMemo(() => {
    const set = new Set(records.map((r) => r.source));
    return Array.from(set).sort();
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (statusFilter !== 'all' && rec.status !== statusFilter) return false;
      if (sourceFilter !== 'all' && rec.source !== sourceFilter) return false;

      if (dateFrom && rec.ingested_at.slice(0, 10) < dateFrom) return false;
      if (dateTo && rec.ingested_at.slice(0, 10) > dateTo) return false;

      if (q) {
        const haystack = `${rec.title} ${rec.entity_name} ${rec.record_id} ${rec.source} ${rec.content_hash} ${rec.classification_reason ?? ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [records, statusFilter, sourceFilter, dateFrom, dateTo, searchQuery]);

  const counts = useMemo(() => {
    return {
      total: records.length,
      validated: records.filter((r) => r.status === 'validated').length,
      normalized: records.filter((r) => r.status === 'normalized').length,
      flagged: records.filter((r) => r.status === 'flagged').length,
      archived: records.filter((r) => r.status === 'archived').length,
    };
  }, [records]);

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await onSeedSampleData();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 5-Column KPI Summary Strip */}
      <section
        aria-label="ملخص السجلات"
        className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200"
      >
        <div className="p-5">
          <p className="text-xs text-slate-500">إجمالي السجلات</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 font-mono tabular-nums" dir="ltr">
            {counts.total}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Validated</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-700 font-mono tabular-nums" dir="ltr">
            {counts.validated}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Normalized</p>
          <p className="mt-1 text-2xl font-semibold text-sky-700 font-mono tabular-nums" dir="ltr">
            {counts.normalized}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Flagged</p>
          <p className="mt-1 text-2xl font-semibold text-amber-700 font-mono tabular-nums" dir="ltr">
            {counts.flagged}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">Archived</p>
          <p className="mt-1 text-2xl font-semibold text-slate-500 font-mono tabular-nums" dir="ltr">
            {counts.archived}
          </p>
        </div>
      </section>

      {/* Filters Toolbar */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              الكل ({records.length})
            </button>
            {RECORD_STATUSES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 font-mono ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSeed}
              disabled={seeding}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {seeding ? 'جارٍ التحميل...' : 'إدراج عينة نظيفة'}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              تحديث
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div className="relative md:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالعنوان، الكيان، المعرّف، أو بصمة SHA-256..."
              className="w-full pr-9 pl-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div>
            <select
              aria-label="تصفية حسب المصدر"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="all">كل المصادر</option>
              {uniqueSources.map((src) => (
                <option key={src} value={src}>
                  {src}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="من تاريخ"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
            <span className="text-slate-400 text-xs">-</span>
            <input
              type="date"
              aria-label="إلى تاريخ"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        </div>
      </section>

      {/* High-Density Records Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="px-6 py-3.5 flex items-center justify-between animate-pulse">
                <div className="h-4 bg-slate-200 rounded w-1/3" />
                <div className="h-4 bg-slate-200 rounded w-1/5" />
                <div className="h-4 bg-slate-200 rounded w-1/6" />
              </div>
            ))}
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900">
              {records.length === 0
                ? 'لا توجد سجلات في intelligence-core / records حتى الآن'
                : 'لا توجد سجلات مطابقة لمعايير التصفية الحالية'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              أضف سجلاً يدوياً لاختبار التنظيف الفوري أو قم بإدراج عينة بيانات نظيفة.
            </p>
            <div className="pt-2 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={onOpenAddModal}
                className="px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors"
              >
                إضافة سجل جديد
              </button>
              {records.length === 0 && (
                <button
                  type="button"
                  onClick={handleSeed}
                  disabled={seeding}
                  className="px-4 py-2 text-sm font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 transition-colors"
                >
                  إدراج عينة نموذجية
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4 whitespace-nowrap">المعرّف والكيان</th>
                  <th className="py-3 px-4 whitespace-nowrap">العنوان وسبب التصنيف</th>
                  <th className="py-3 px-4 whitespace-nowrap">المصدر والثقة</th>
                  <th className="py-3 px-4 whitespace-nowrap text-left" dir="ltr">
                    Value
                  </th>
                  <th className="py-3 px-4 whitespace-nowrap">الحالة</th>
                  <th className="py-3 px-4 whitespace-nowrap" dir="ltr">
                    ingested_at (UTC)
                  </th>
                  <th className="py-3 px-4 whitespace-nowrap text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredRecords.map((rec) => {
                  const statusMeta = STATUS_LABELS[rec.status] ?? STATUS_LABELS.validated;
                  const confidenceText =
                    CONFIDENCE_LABELS[rec.confidence_level ?? 'high'] ?? 'ثقة عالية';
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 align-middle">
                        <div className="font-mono text-xs text-slate-900" dir="ltr">
                          {rec.record_id}
                        </div>
                        <div className="text-xs text-slate-500 truncate max-w-[180px]">
                          {rec.entity_name}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 align-middle">
                        <div className="font-medium text-slate-900 max-w-[260px] truncate">
                          {rec.title}
                        </div>
                        {rec.classification_reason && (
                          <div className="text-xs text-slate-500 truncate max-w-[260px]">
                            {rec.classification_reason}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 align-middle">
                        <div className="flex items-center gap-1.5 text-xs text-slate-600 font-mono" dir="ltr">
                          <span>{rec.source}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-400">{rec.category}</span>
                        </div>
                        <div className="text-xs text-slate-500">
                          {confidenceText}
                          {rec.geo_coordinates ? ` · ${rec.geo_coordinates}` : ''}
                        </div>
                      </td>
                      <td
                        className="py-2.5 px-4 align-middle text-left font-mono tabular-nums text-slate-900 whitespace-nowrap"
                        dir="ltr"
                      >
                        {rec.metric_value.toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 4,
                        })}{' '}
                        <span className="text-xs text-slate-500">{rec.currency_or_unit}</span>
                      </td>
                      <td className="py-2.5 px-4 align-middle whitespace-nowrap">
                        <select
                          aria-label={`تغيير حالة ${rec.title}`}
                          value={rec.status}
                          disabled={rec.status === 'archived'}
                          onChange={(e) => onUpdateStatus(rec.id, e.target.value as RecordStatus)}
                          className={`text-xs font-medium bg-transparent border border-slate-200 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-slate-900 disabled:opacity-60 ${statusMeta.colorClass}`}
                        >
                          {RECORD_STATUSES.map((st) => (
                            <option key={st} value={st} className="text-slate-900">
                              {STATUS_LABELS[st].label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td
                        className="py-2.5 px-4 align-middle font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap"
                        dir="ltr"
                      >
                        {rec.ingested_at.replace('T', ' ').slice(0, 19)}Z
                      </td>
                      <td className="py-2.5 px-4 align-middle whitespace-nowrap">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedRecord(rec)}
                            aria-label="معاينة التفاصيل"
                            className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 transition-colors"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRecord(rec.id)}
                            aria-label="حذف السجل"
                            className="p-1.5 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Record JSON Inspector Modal */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full overflow-hidden shadow-lg">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                تفاصيل المستند في intelligence-core / records
              </h3>
              <button
                type="button"
                onClick={() => setSelectedRecord(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500" dir="ltr">
                <span>ID: {selectedRecord.record_id}</span>
                <span aria-hidden="true">·</span>
                <span>Status: {selectedRecord.status}</span>
                <span aria-hidden="true">·</span>
                <span>Confidence: {selectedRecord.confidence_level ?? 'high'}</span>
                <span aria-hidden="true">·</span>
                <span>UTC: {selectedRecord.ingested_at}</span>
              </div>
              {selectedRecord.classification_reason && (
                <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-3">
                  سبب التصنيف: {selectedRecord.classification_reason}
                </p>
              )}
              <pre
                dir="ltr"
                className="p-4 bg-slate-900 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed"
              >
                {JSON.stringify(selectedRecord, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
