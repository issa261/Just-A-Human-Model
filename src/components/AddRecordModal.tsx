import React, { useState } from 'react';
import { X } from 'lucide-react';
import { cleanAndNormalizeRecords } from '../lib/pipelineEngine';
import { CleanedRecordPayload, RecordStatus, VALIDATION_LIMITS } from '../types/nexus';

interface AddRecordModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmitRecord: (cleaned: CleanedRecordPayload) => Promise<void>;
}

export const AddRecordModal: React.FC<AddRecordModalProps> = ({
  isOpen,
  onClose,
  onSubmitRecord,
}) => {
  const [title, setTitle] = useState('');
  const [entityName, setEntityName] = useState('');
  const [source, setSource] = useState('manual:dashboard');
  const [category, setCategory] = useState('telemetry');
  const [metricInput, setMetricInput] = useState('');
  const [currencyOrUnit, setCurrencyOrUnit] = useState('USD');
  const [status, setStatus] = useState<RecordStatus | 'auto'>('auto');
  const [rawNotes, setRawNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const rawPayload: Record<string, unknown> = {
      title,
      entity_name: entityName || 'Unassigned',
      source,
      category,
      metric_value: metricInput,
      currency_or_unit: currencyOrUnit,
      raw_notes: rawNotes,
    };

    if (status !== 'auto') {
      rawPayload.status = status;
    }

    const { records } = await cleanAndNormalizeRecords([rawPayload], source || 'manual:dashboard');
    if (records.length === 0) {
      setError('تأكد من إدخال عنوان صالح وقيمة رقمية صحيحة (لن تُقبل القيم الفارغة أو غير الرقمية).');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitRecord(records[0]);
      setTitle('');
      setEntityName('');
      setMetricInput('');
      setRawNotes('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ السجل في قاعدة البيانات.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-record-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full overflow-hidden shadow-lg">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 id="add-record-title" className="text-base font-semibold text-slate-900">
            إضافة سجل جديد واختبار التنظيف
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-xs text-slate-500">
            تمر المدخلات تلقائياً عبر دالة التنظيف والتوحيد وحساب بصمة SHA-256 وطابع UTC قبل حفظها في{' '}
            <span className="font-mono text-slate-700" dir="ltr">
              intelligence-core / records
            </span>
            .
          </p>

          {error && (
            <div className="p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                عنوان السجل <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.TITLE_MAX}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثال: Cloud Cluster Billing Sync"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                الكيان أو الحساب
              </label>
              <input
                type="text"
                maxLength={VALIDATION_LIMITS.ENTITY_MAX}
                value={entityName}
                onChange={(e) => setEntityName(e.target.value)}
                placeholder="Riyadh Core Node"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">المصدر</label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.SOURCE_MAX}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                dir="ltr"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                القيمة الرقمية (يدعم رموز العملات مثل $1,250.50){' '}
                <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                value={metricInput}
                onChange={(e) => setMetricInput(e.target.value)}
                placeholder="$1,250.50"
                dir="ltr"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                العملة أو الوحدة
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.UNIT_MAX}
                value={currencyOrUnit}
                onChange={(e) => setCurrencyOrUnit(e.target.value)}
                dir="ltr"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">التصنيف</label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.CATEGORY_MAX}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                dir="ltr"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">الحالة</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as RecordStatus | 'auto')}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                <option value="auto">تحديد تلقائي (حسب القيمة)</option>
                <option value="validated">validated — موثق</option>
                <option value="normalized">normalized — مُطبّع</option>
                <option value="flagged">flagged — مرصود</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات</label>
              <textarea
                rows={2}
                maxLength={VALIDATION_LIMITS.NOTES_MAX}
                value={rawNotes}
                onChange={(e) => setRawNotes(e.target.value)}
                placeholder="ملاحظات اختيارية حول مصدر البيانات..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'جارٍ التنظيف والحفظ...' : 'تنظيف وحفظ السجل'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
