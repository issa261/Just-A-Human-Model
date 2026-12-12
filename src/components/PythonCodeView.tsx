import React, { useEffect, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';

const FILE_ORDER = [
  'nexus_pipeline.py',
  'requirements.txt',
  'test_pipeline.py',
  'sample_data.json',
  'sample_data.csv',
  '.env.example',
];

export const PythonCodeView: React.FC = () => {
  const [files, setFiles] = useState<Record<string, string>>({});
  const [selectedFile, setSelectedFile] = useState<string>('nexus_pipeline.py');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/python-files')
      .then((res) => res.json())
      .then((data: { files?: Record<string, string> }) => {
        if (active && data.files) {
          setFiles(data.files);
        }
      })
      .catch((err) => console.error('Failed to load python files:', err))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const currentContent = files[selectedFile] ?? '';

  const handleCopy = async () => {
    if (!currentContent) return;
    await navigator.clipboard.writeText(currentContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    if (!currentContent) return;
    const blob = new Blob([currentContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = selectedFile;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">
              كود خط أنابيب البيانات بلغة Python
            </h1>
            <p className="text-sm text-slate-600">
              يتضمن دوال <span className="font-mono text-slate-800">fetch_external_data</span> و{' '}
              <span className="font-mono text-slate-800">clean_and_normalize_records</span> و{' '}
              <span className="font-mono text-slate-800">insert_records_to_db</span> مع دعم{' '}
              <span className="font-mono text-slate-800">MONGODB_URI</span> و Firestore Native mode.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'تم النسخ' : 'نسخ الكود'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              تنزيل الملف
            </button>
          </div>
        </div>

        {/* File Tabs */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto">
          {FILE_ORDER.filter((name) => files[name] !== undefined || loading).map((fileName) => (
            <button
              key={fileName}
              type="button"
              onClick={() => setSelectedFile(fileName)}
              dir="ltr"
              className={`px-3 py-1.5 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                selectedFile === fileName
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {fileName}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="h-72 bg-slate-100 rounded-md animate-pulse" />
        ) : (
          <pre
            dir="ltr"
            className="p-5 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed max-h-[600px]"
          >
            {currentContent}
          </pre>
        )}
      </section>
    </div>
  );
};
