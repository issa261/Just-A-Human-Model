import { TRUSTED_SOURCE_DOMAINS, TrustedSourceDomain } from './trustedSources.ts';

export type ResponsePattern =
  | 'direct_answer'
  | 'detailed_explanation'
  | 'technical_analysis'
  | 'scientific_analysis'
  | 'comparison'
  | 'troubleshooting'
  | 'action_steps'
  | 'documented_research'
  | 'summarization'
  | 'user_files_based';

export interface QuestionAnalysis {
  originalQuery: string;
  language: 'ar' | 'en' | 'mixed';
  intent: string;
  coreTopic: string;
  domain: TrustedSourceDomain;
  responsePattern: ResponsePattern;
  detailLevel: 'brief' | 'balanced' | 'deep';
  entities: string[];
  dates: string[];
  numbers: string[];
  isMutableFact: boolean;
  riskLevel: 'low' | 'medium' | 'high';
  needsWebResearch: boolean;
  needsComparison: boolean;
  dependsOnPreviousTurn: boolean;
  needsCitations: boolean;
  needsFileAnalysis: boolean;
  expandedQueries: {
    arabic: string[];
    english: string[];
  };
  subQuestions: string[];
}

const AR_EN_TERM_MAP: Array<[RegExp, string]> = [
  [/الذكاء الاصطناعي|نموذج لغوي|ترانسفورمر|انتباه/g, 'transformer large language model architecture'],
  [/الاسترجاع|قاعدة المعرفة|rag/gi, 'retrieval augmented generation RAG architecture'],
  [/أمن|ثغرة|اختراق|سيبراني|حماية/g, 'cybersecurity OWASP NIST AI risk'],
  [/بايثون|فاست|برمجة|كود|واجهة|تتبع|opentelemetry|fastapi/gi, 'Python FastAPI OpenTelemetry software engineering documentation'],
  [/صحة|طب|مرض|علاج|وباء|منظمة الصحة/g, 'WHO PubMed medical research evidence'],
  [/اقتصاد|تضخم|ناتج|البنك الدولي|صندوق النقد/g, 'World Bank IMF economic indicators data'],
  [/زراعة|غذاء|محصول|فاو/g, 'FAO agriculture food production statistics'],
  [/تغير المناخ|بيئة|طاقة|فيزياء|علم/g, 'Nature Science peer reviewed research'],
  [/سحابة|جوجل كلاود|دوكر|حاوية/g, 'Google Cloud Docker Cloud Run documentation'],
];

const KNOWN_ENTITIES = [
  'JUST A HUMAN MODEL',
  'intelligence-core',
  'Firestore',
  'Google Cloud',
  'OpenTelemetry',
  'FastAPI',
  'PyTorch',
  'Hugging Face',
  'SentencePiece',
  'Docker',
  'OWASP',
  'NIST',
  'MITRE',
  'CISA',
  'PubMed',
  'WHO',
  'Nature',
  'Science',
  'Cochrane',
  'World Bank',
  'IMF',
  'UN Data',
  'FAO',
  'arXiv',
  'MDN',
  'Git',
  'Transformer',
  'RMSNorm',
  'SwiGLU',
  'RoPE',
  'BPE',
  'RAG',
  'MongoDB',
];

function detectLanguage(query: string): QuestionAnalysis['language'] {
  const arCount = (query.match(/[\u0600-\u06FF]/g) ?? []).length;
  const enCount = (query.match(/[A-Za-z]/g) ?? []).length;
  if (arCount > 0 && enCount > 2) return 'mixed';
  if (arCount > 0) return 'ar';
  return 'en';
}

function extractEntities(query: string): string[] {
  const lower = query.toLowerCase();
  const found: string[] = [];
  for (const ent of KNOWN_ENTITIES) {
    if (lower.includes(ent.toLowerCase())) {
      found.push(ent);
    }
  }
  const capitalized = query.match(/\b[A-Z][A-Za-z0-9._-]{2,}\b/g) ?? [];
  for (const cap of capitalized) {
    if (!found.some((f) => f.toLowerCase() === cap.toLowerCase())) {
      found.push(cap);
    }
  }
  return found.slice(0, 10);
}

function extractDatesAndNumbers(query: string): { dates: string[]; numbers: string[] } {
  const dates = Array.from(
    new Set(
      query.match(/\b(?:19\d{2}|20\d{2})(?:-\d{2}(?:-\d{2})?)?\b/g) ?? [],
    ),
  ).slice(0, 6);
  const numbers = Array.from(
    new Set(
      query.match(/\b\d+(?:\.\d+)?%?\b/g) ?? [],
    ),
  ).slice(0, 10);
  return { dates, numbers };
}

function detectDomain(query: string): TrustedSourceDomain {
  const q = query.toLowerCase();
  if (/(owasp|nist|mitre|cisa|أمن سيبراني|سيبراني|ثغرة|حماية|اختراق|تشفير|ssrf)/.test(q)) {
    return 'Cybersecurity';
  }
  if (/(pubmed|who|cochrane|(?:^|\s)طب(?:\s|$)|الطب|صحة|مرض|دواء|علاج|سريري|لقاح|مناعة)/.test(q)) {
    return 'Medicine';
  }
  if (/(fao|زراعة|محصول|أمن غذائي|تربة|(?:^|\s)الري(?:\s|$)|شبكة ري)/.test(q)) {
    return 'Agriculture';
  }
  if (/(world bank|imf|gdp|اقتصاد|تضخم|بنك دولي|صندوق النقد|عملة|نمو اقتصادي)/.test(q)) {
    return 'Economics';
  }
  if (/(python|fastapi|opentelemetry|docker|git|mdn|typescript|react|\bapi\b|برمجة|كود|خادم|تطوير)/.test(q)) {
    return 'Software Engineering';
  }
  if (/(transformer|attention|rope|swiglu|llm|huggingface|prompt|token|ذكاء اصطناعي|نموذج لغوي|\brag\b)/.test(q)) {
    return 'Artificial Intelligence';
  }
  if (/(pytorch|sentencepiece|training|loss|gradient|تعلم آلي|تدريب|أوزان)/.test(q)) {
    return 'Machine Learning';
  }
  if (/(nature|science|arxiv|ncbi|فيزياء|كيمياء|بيولوجيا|بحث علمي|مجلة علمية|أبحاث)/.test(q)) {
    return 'Science';
  }
  if (/(un data|أمم متحدة|منظمة دولية)/.test(q)) {
    return 'International Organizations';
  }
  if (/(جغرافيا|خريطة|إحداثيات|تضاريس|geojson|kml)/.test(q)) {
    return 'Geography';
  }
  if (/(تعليم|منهج|جامعة|تدريس)/.test(q)) {
    return 'Education';
  }
  if (/(حكومة|تشريع|نظام رسمي|وزارة)/.test(q)) {
    return 'Government';
  }
  return TRUSTED_SOURCE_DOMAINS[12]; // General Knowledge
}

function detectResponsePattern(query: string, hasAttachment: boolean): ResponsePattern {
  const q = query.toLowerCase();
  if (hasAttachment || /(مرفق|ملف|المستند المرفق|حلل هذا الملف|في الملف)/.test(q)) {
    return 'user_files_based';
  }
  if (/(قارن|مقارنة|الفرق بين|أيهما أفضل|مقابل|vs|compare)/.test(q)) {
    return 'comparison';
  }
  if (/(خطأ|مشكلة|لا يعمل|فشل|إصلاح|حل مشكلة|عطل|error|bug|fix)/.test(q)) {
    return 'troubleshooting';
  }
  if (/(خطوات|كيف أنفذ|دليل|طريقة عمل|إعداد|how to|steps)/.test(q)) {
    return 'action_steps';
  }
  if (/(لخص|تلخيص|اختصار|موجز|summarize)/.test(q)) {
    return 'summarization';
  }
  if (/(مصدر|موثق|مرجع|أحدث|دراسة|بحث|إحصائية|تقرير رسمي|citation|source)/.test(q)) {
    return 'documented_research';
  }
  if (/(معمارية|تقني|خوارزمية|بنية|شبكة|كود|api|transformer|rag|opentelemetry|fastapi)/.test(q)) {
    return 'technical_analysis';
  }
  if (/(علمي|دراسة|سريري|بيولوجي|فيزيائي|تجربة)/.test(q)) {
    return 'scientific_analysis';
  }
  if (/(اشرح|فسر|ما هو بالتفصيل|لماذا|explain)/.test(q)) {
    return 'detailed_explanation';
  }
  return 'direct_answer';
}

function splitCompoundQuestions(query: string): string[] {
  const normalized = query.replace(/\s+/g, ' ').trim();
  const parts = normalized
    .split(/(?:؟|\?|\s+ثم\s+|\s+بالإضافة إلى\s+|\s+وكذلك\s+)/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 6);
  if (parts.length <= 1) return [normalized];
  return parts.slice(0, 4);
}

export function analyzeUserQuestion(params: {
  query: string;
  hasPreviousTurns: boolean;
  hasAttachedFiles: boolean;
  forceWebResearch?: boolean;
}): QuestionAnalysis {
  const cleanQuery = params.query.normalize('NFC').replace(/\s+/g, ' ').trim();
  const language = detectLanguage(cleanQuery);
  const domain = detectDomain(cleanQuery);
  const responsePattern = detectResponsePattern(cleanQuery, params.hasAttachedFiles);
  const entities = extractEntities(cleanQuery);
  const { dates, numbers } = extractDatesAndNumbers(cleanQuery);
  const needsComparison = responsePattern === 'comparison';
  const dependsOnPreviousTurn =
    params.hasPreviousTurns &&
    /(السابق|هذا|ذلك|أكمل|المثال السابق|كما ذكرت|وماذا عن|بناءً على ما سبق|نفس الموضوع)/.test(
      cleanQuery,
    );

  const isMutableFact =
    /(أحدث|حديث|اليوم|الآن|2024|2025|2026|سعر|تضخم|إصدار|حالي|جديد|latest|current|recent|today|version|status)/i.test(
      cleanQuery,
    ) || domain === 'Economics';

  const riskLevel: QuestionAnalysis['riskLevel'] =
    domain === 'Medicine' || domain === 'Cybersecurity' || domain === 'Government'
      ? 'high'
      : domain === 'Economics' || domain === 'Science' || domain === 'Software Engineering'
        ? 'medium'
        : 'low';

  const needsCitations =
    responsePattern === 'documented_research' ||
    responsePattern === 'scientific_analysis' ||
    /(مصدر|مرجع|دليل|رابط|موثوق|إحصائية|توثيق|رسمي|دراسة|citation|source|docs)/i.test(cleanQuery);

  const needsWebResearch =
    Boolean(params.forceWebResearch) ||
    needsCitations ||
    isMutableFact ||
    /(إنترنت|ابحث في الويب|متعارضة|معلومة قديمة)/.test(cleanQuery);

  const detailLevel: QuestionAnalysis['detailLevel'] =
    responsePattern === 'direct_answer' || responsePattern === 'summarization'
      ? 'brief'
      : responsePattern === 'detailed_explanation' ||
          responsePattern === 'technical_analysis' ||
          responsePattern === 'scientific_analysis' ||
          responsePattern === 'comparison'
        ? 'deep'
        : 'balanced';

  const englishTerms: string[] = [];
  for (const [pattern, enQuery] of AR_EN_TERM_MAP) {
    if (pattern.test(cleanQuery)) {
      englishTerms.push(enQuery);
    }
  }
  if (englishTerms.length === 0) {
    const latinWords = cleanQuery.match(/[A-Za-z0-9._-]{2,}/g) ?? [];
    if (latinWords.length > 0) {
      englishTerms.push(latinWords.join(' '));
    } else {
      englishTerms.push(`${domain} official documentation`);
    }
  }

  const subQuestions = splitCompoundQuestions(cleanQuery);
  const intent =
    responsePattern === 'comparison'
      ? 'المقارنة المنهجية بين مفاهيم أو خيارات محددة'
      : responsePattern === 'troubleshooting'
        ? 'تشخيص مشكلة واقتراح خطوات حل عملية'
        : responsePattern === 'documented_research'
          ? 'جمع حقائق مدعومة بمصادر رسمية وروابط قابلة للتحقق'
          : responsePattern === 'user_files_based'
            ? 'تحليل محتوى الملفات المرفقة والإجابة استناداً إليها'
            : 'الحصول على إجابة دقيقة ومباشرة في المجال المحدد';

  const coreTopic = cleanQuery.slice(0, 90);

  return {
    originalQuery: cleanQuery,
    language,
    intent,
    coreTopic,
    domain,
    responsePattern,
    detailLevel,
    entities,
    dates,
    numbers,
    isMutableFact,
    riskLevel,
    needsWebResearch,
    needsComparison,
    dependsOnPreviousTurn,
    needsCitations,
    needsFileAnalysis: params.hasAttachedFiles || responsePattern === 'user_files_based',
    expandedQueries: {
      arabic: [cleanQuery, ...subQuestions.filter((s) => s !== cleanQuery)].slice(0, 3),
      english: Array.from(new Set(englishTerms)).slice(0, 3),
    },
    subQuestions,
  };
}
