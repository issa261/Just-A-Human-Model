import React, { useEffect, useState } from 'react';

interface HealthStatus {
  service: string;
  database: string;
  collection: string;
  firestoreConfigured: boolean;
  mongodbConfigured: boolean;
}

export const DeploymentGuideView: React.FC = () => {
  const [health, setHealth] = useState<HealthStatus | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: HealthStatus) => setHealth(data))
      .catch(() => null);
  }, []);

  return (
    <div className="space-y-6 max-w-4xl">
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h1 className="text-lg font-bold text-slate-900">
          بنية النظام وضبط متغيرات البيئة والنشر السحابي
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          تم تصميم نظام <strong className="text-slate-900">Nexus</strong> ليعمل بأمان تام دون تضمين
          أي كلمات مرور أو مفاتيح وصول داخل الشيفرة المصدرية، مع دعم الاتصال المزدوج بقاعدة{' '}
          <span className="font-mono text-slate-800">intelligence-core</span> عبر Firestore Native
          أو بروتوكول MongoDB (<span className="font-mono text-slate-800">MONGODB_URI</span>).
        </p>

        {health && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 text-xs">
            <div>
              <span className="text-slate-500">قاعدة البيانات النشطة</span>
              <p className="font-mono text-sm font-semibold text-slate-900 mt-0.5" dir="ltr">
                {health.database}
              </p>
            </div>
            <div>
              <span className="text-slate-500">المجموعة الافتراضية</span>
              <p className="font-mono text-sm font-semibold text-slate-900 mt-0.5" dir="ltr">
                {health.collection}
              </p>
            </div>
            <div>
              <span className="text-slate-500">حالة الاتصال</span>
              <p className="font-mono text-sm font-semibold text-slate-900 mt-0.5" dir="ltr">
                Firestore: {health.firestoreConfigured ? 'Ready' : 'Unset'} · MongoURI:{' '}
                {health.mongodbConfigured ? 'Set' : 'Optional'}
              </p>
            </div>
          </div>
        )}
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">01. الهيكل الكامل للملفات</h2>
        <pre
          dir="ltr"
          className="p-4 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed"
        >{`nexus/
├── .env.example                 # قالب متغيرات البيئة (بدون أسرار)
├── firebase-blueprint.json      # مخطط الكيانات Record و PipelineRun
├── firestore.rules              # قواعد أمان Firestore الصارمة
├── server.ts                    # خادم Express + بوابة /api/pipeline و /api/mongo
├── python/
│   ├── nexus_pipeline.py        # كود Python الكامل للتنظيف والإدراج
│   ├── requirements.txt         # pymongo, python-dotenv, requests, google-cloud-firestore
│   ├── test_pipeline.py         # اختبارات الوحدة لتنظيف البيانات وإزالة التكرار
│   ├── sample_data.json         # بيانات JSON خام للاختبار
│   └── sample_data.csv          # بيانات CSV خام للاختبار
└── src/
    ├── lib/firebase.ts          # تهيئة Firestore (intelligence-core) و Auth
    ├── lib/pipelineEngine.ts    # محرك التنظيف وبصمة SHA-256 بالمتصفح والخادم
    └── components/              # لوحة التحكم، عارض الكود، ومختبر المعالجة`}</pre>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">02. ضبط متغيرات البيئة وتشغيل Python محلياً</h2>
        <pre
          dir="ltr"
          className="p-4 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed"
        >{`# 1) إنشاء بيئة Python افتراضية وتثبيت الحزم
python3 -m venv .venv && source .venv/bin/activate
pip install -r python/requirements.txt

# 2) نسخ قالب متغيرات البيئة وتعبئة بيانات الاتصال
cp .env.example .env
export MONGODB_URI="mongodb://<username>:<password>@36278b1e-29e0-4350-8a0a-f44360d35c36.africa-south1.firestore.goog:443/intelligence-core?loadBalanced=true&tls=true&authMechanism=SCRAM-SHA-256&retryWrites=false"
export NEXUS_DB_NAME="intelligence-core"
export NEXUS_COLLECTION="records"

# 3) اختبار التنظيف وإزالة التكرار بدون كتابة فعلية (Dry Run)
python3 python/nexus_pipeline.py --source csv --path python/sample_data.csv --dry-run

# 4) تشغيل الإدراج الفعلي إلى قاعدة intelligence-core
python3 python/nexus_pipeline.py --source json --path python/sample_data.json

# 5) تشغيل اختبارات الوحدة
python3 -m unittest discover -s python -p "test_*.py" -v`}</pre>
      </section>

      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">03. النشر على Google Cloud Run</h2>
        <pre
          dir="ltr"
          className="p-4 bg-slate-950 text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed"
        >{`# بناء واجهة الويب والخادم
npm install
npm run build

# رفع التطبيق مع تمرير متغيرات البيئة عبر Secret Manager
gcloud run deploy nexus-intelligence-core \\
  --source . \\
  --region europe-west1 \\
  --set-env-vars="NEXUS_DB_NAME=intelligence-core,NEXUS_COLLECTION=records" \\
  --set-secrets="MONGODB_URI=nexus-mongodb-uri:latest"`}</pre>
      </section>
    </div>
  );
};
