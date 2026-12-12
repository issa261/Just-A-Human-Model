import crypto from 'crypto';

export const SPECIAL_TOKENS = {
  PAD: '<|pad|>',
  BOS: '<|bos|>',
  EOS: '<|eos|>',
  UNK: '<|unk|>',
  SYSTEM: '<|system|>',
  USER: '<|user|>',
  ASSISTANT: '<|assistant|>',
  END: '<|end|>',
} as const;

export interface TokenizerConfig {
  version: string;
  targetVocabSize: number;
  preserveDiacritics: boolean;
  normalizeAlef: boolean;
}

export interface TokenizerEfficiencyReport {
  wordCount: number;
  tokenCount: number;
  tokensPerWord: number;
  unknownCount: number;
  unknownRate: number;
  arabicCharCount: number;
  englishCharCount: number;
  digitCount: number;
}

export interface SerializedTokenizer {
  version: string;
  vocabHash: string;
  config: TokenizerConfig;
  vocab: string[];
  merges: Array<[string, string]>;
}

const DEFAULT_ARABIC_SEED_CORPUS: string[] = [
  'مرحبا بك في نموذج جاست هيومان العربي الأصلي المطور على معمارية ترانسفورمر.',
  'نموذج ذكاء اصطناعي لغوي عربي مستقل يمتلك أوزانه الخاصة وقاعدة معرفة دائمة.',
  'تحليل البيانات وتنظيف السجلات والتحقق من البصمة الرقمية وتوحيد المعايير الزمنية.',
  'أهلا وسهلا، كيف أقدر أساعدك اليوم في التحليل أو البرمجة أو إدارة البيانات؟',
  'شلونك وش أخبارك؟ النظام جاهز للمحادثة المباشرة والتدريب المستمر.',
  'إزيك النهارده؟ تم تجهيز الطبقات العصبية وحفظ نقطة الفحص بنجاح.',
  'الاسترجاع الهجين يربط السجلات الموثقة في intelligence-core مع السياق.',
  'الأرقام العربية ١٢٣٤٥٦٧٨٩٠ والأرقام الغربية 0123456789 وعلامات الترقيم ، ؛ ؟ ! . :',
  'الحركات والتشكيل: الْعِلْمُ نُورٌ وَالْمَعْرِفَةُ أَسَاسُ التَّطَوُّرِ.',
  'Mixed Arabic and English: Native Transformer RoPE RMSNorm SwiGLU KV Cache API.',
  '<|system|> أنت نموذج لغوي عربي أصلي موثوق. <|end|>',
  '<|user|> ما هو وضع النموذج الحالي؟ <|end|> <|assistant|> النموذج يعمل بنجاح. <|end|>',
];

export class ArabicBpeTokenizer {
  public config: TokenizerConfig;
  public vocab: string[] = [];
  public tokenToId: Map<string, number> = new Map();
  public merges: Array<[string, string]> = [];
  private mergeRanks: Map<string, number> = new Map();
  public vocabHash = '';

  constructor(config?: Partial<TokenizerConfig>) {
    this.config = {
      version: config?.version ?? 'ar-bpe-v1.0.0',
      targetVocabSize: config?.targetVocabSize ?? 1024,
      preserveDiacritics: config?.preserveDiacritics ?? true,
      normalizeAlef: config?.normalizeAlef ?? false,
    };
    this.train(DEFAULT_ARABIC_SEED_CORPUS, this.config.targetVocabSize);
  }

  public preprocess(text: string): string {
    let normalized = text.normalize('NFC');
    if (!this.config.preserveDiacritics) {
      normalized = normalized.replace(/[\u064B-\u065F\u0670]/g, '');
    }
    if (this.config.normalizeAlef) {
      normalized = normalized.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي');
    }
    return normalized;
  }

  private splitWordsPreservingSpecials(text: string): string[] {
    const specialPattern = /(<\|(?:pad|bos|eos|unk|system|user|assistant|end)\|>)/g;
    const segments = text.split(specialPattern).filter(Boolean);
    const pieces: string[] = [];
    const specialSet = new Set<string>(Object.values(SPECIAL_TOKENS));

    for (const seg of segments) {
      if (specialSet.has(seg)) {
        pieces.push(seg);
      } else {
        const subParts = seg.match(/\s+|[\u0600-\u06FF]+|[A-Za-z]+|[0-9\u0660-\u0669]+|./gu) ?? [];
        for (const p of subParts) {
          pieces.push(p);
        }
      }
    }
    return pieces;
  }

  public train(corpusTexts: string[], targetVocabSize = this.config.targetVocabSize): void {
    this.config.targetVocabSize = targetVocabSize;
    const specials = Object.values(SPECIAL_TOKENS);
    const vocabSet = new Set<string>(specials);

    // Essential base alphabet (Arabic, diacritics, Arabic/Western digits, ASCII, punctuation)
    const baseChars =
      ' \n\tابتثجحخدذرزسشصضطظعغفقكلمنهويىةأإآؤئءـ' +
      '\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652' +
      '٠١٢٣٤٥٦٧٨٩0123456789' +
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ' +
      '.,!?;:\'"()[]{}-_/\\@#$%^&*+=~`|،؛؟«»…·';
    for (const ch of baseChars) {
      vocabSet.add(ch);
    }

    const wordFreq = new Map<string, number>();
    const specialSet = new Set<string>(specials);

    for (const rawDoc of corpusTexts) {
      const clean = this.preprocess(rawDoc);
      for (const piece of this.splitWordsPreservingSpecials(clean)) {
        if (specialSet.has(piece)) continue;
        for (const ch of Array.from(piece)) {
          vocabSet.add(ch);
        }
        if (piece.length >= 2 && !/^\s+$/.test(piece)) {
          const spaced = Array.from(piece).join('\u0001');
          wordFreq.set(spaced, (wordFreq.get(spaced) ?? 0) + 1);
        }
      }
    }

    this.merges = [];
    this.mergeRanks.clear();

    while (vocabSet.size < targetVocabSize) {
      const pairCounts = new Map<string, number>();
      for (const [word, freq] of wordFreq.entries()) {
        const symbols = word.split('\u0001');
        for (let i = 0; i < symbols.length - 1; i += 1) {
          const key = `${symbols[i]}\u0002${symbols[i + 1]}`;
          pairCounts.set(key, (pairCounts.get(key) ?? 0) + freq);
        }
      }

      let bestPair = '';
      let bestFreq = 1;
      for (const [pair, freq] of pairCounts.entries()) {
        if (freq > bestFreq) {
          bestFreq = freq;
          bestPair = pair;
        }
      }
      if (!bestPair) break;

      const [a, b] = bestPair.split('\u0002');
      const merged = `${a}${b}`;
      this.merges.push([a, b]);
      this.mergeRanks.set(bestPair, this.merges.length - 1);
      vocabSet.add(merged);

      const nextWordFreq = new Map<string, number>();
      for (const [word, freq] of wordFreq.entries()) {
        const symbols = word.split('\u0001');
        const updated: string[] = [];
        let i = 0;
        while (i < symbols.length) {
          if (i < symbols.length - 1 && symbols[i] === a && symbols[i + 1] === b) {
            updated.push(merged);
            i += 2;
          } else {
            updated.push(symbols[i]);
            i += 1;
          }
        }
        nextWordFreq.set(updated.join('\u0001'), freq);
      }
      wordFreq.clear();
      for (const [k, v] of nextWordFreq.entries()) wordFreq.set(k, v);
    }

    this.vocab = Array.from(vocabSet).slice(0, targetVocabSize);
    this.rebuildIndex();
  }

  private rebuildIndex(): void {
    this.tokenToId.clear();
    this.vocab.forEach((tok, idx) => {
      this.tokenToId.set(tok, idx);
    });
    // The merge table and preprocessing settings affect token-to-ID mapping too;
    // include them in the fingerprint so checkpoints cannot load against a
    // tokenizer that merely happens to share the same vocabulary list.
    this.vocabHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          version: this.config.version,
          config: this.config,
          vocab: this.vocab,
          merges: this.merges,
        }),
      )
      .digest('hex')
      .slice(0, 16);
  }

  private applyBpe(word: string): string[] {
    let symbols = Array.from(word);
    if (symbols.length <= 1) return symbols;

    while (symbols.length > 1) {
      let bestIdx = -1;
      let bestRank = Infinity;
      for (let i = 0; i < symbols.length - 1; i += 1) {
        const key = `${symbols[i]}\u0002${symbols[i + 1]}`;
        const rank = this.mergeRanks.get(key);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestIdx = i;
        }
      }
      if (bestIdx === -1) break;
      const merged = `${symbols[bestIdx]}${symbols[bestIdx + 1]}`;
      symbols = [
        ...symbols.slice(0, bestIdx),
        merged,
        ...symbols.slice(bestIdx + 2),
      ];
    }
    return symbols;
  }

  public encode(text: string, addBos = false, addEos = false): number[] {
    const clean = this.preprocess(text);
    const specialSet = new Set<string>(Object.values(SPECIAL_TOKENS));
    const unkId = this.tokenToId.get(SPECIAL_TOKENS.UNK) ?? 3;
    const ids: number[] = [];

    if (addBos) {
      const bosId = this.tokenToId.get(SPECIAL_TOKENS.BOS);
      if (bosId !== undefined) ids.push(bosId);
    }

    for (const piece of this.splitWordsPreservingSpecials(clean)) {
      if (specialSet.has(piece)) {
        ids.push(this.tokenToId.get(piece) ?? unkId);
      } else {
        const bpeTokens = this.applyBpe(piece);
        for (const tok of bpeTokens) {
          const directId = this.tokenToId.get(tok);
          if (directId !== undefined) {
            ids.push(directId);
          } else {
            for (const ch of Array.from(tok)) {
              ids.push(this.tokenToId.get(ch) ?? unkId);
            }
          }
        }
      }
    }

    if (addEos) {
      const eosId = this.tokenToId.get(SPECIAL_TOKENS.EOS);
      if (eosId !== undefined) ids.push(eosId);
    }
    return ids;
  }

  public decode(ids: number[], skipSpecials = true): string {
    const specialSet = new Set<string>(Object.values(SPECIAL_TOKENS));
    const parts: string[] = [];
    for (const id of ids) {
      const tok = this.vocab[id];
      if (!tok) continue;
      if (skipSpecials && specialSet.has(tok)) continue;
      parts.push(tok);
    }
    return parts.join('');
  }

  public formatChatPrompt(
    systemPrompt: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    userMessage: string,
  ): string {
    const chunks = [`${SPECIAL_TOKENS.SYSTEM}\n${systemPrompt}\n${SPECIAL_TOKENS.END}`];
    for (const turn of history.slice(-4)) {
      const roleTag = turn.role === 'user' ? SPECIAL_TOKENS.USER : SPECIAL_TOKENS.ASSISTANT;
      chunks.push(`${roleTag}\n${turn.content}\n${SPECIAL_TOKENS.END}`);
    }
    chunks.push(`${SPECIAL_TOKENS.USER}\n${userMessage}\n${SPECIAL_TOKENS.END}`);
    chunks.push(`${SPECIAL_TOKENS.ASSISTANT}\n`);
    return chunks.join('\n');
  }

  public measureEfficiency(sampleText: string): TokenizerEfficiencyReport {
    const clean = this.preprocess(sampleText);
    const ids = this.encode(clean, false, false);
    const unkId = this.tokenToId.get(SPECIAL_TOKENS.UNK) ?? 3;
    const words = clean.trim().split(/\s+/).filter(Boolean);
    const unknownCount = ids.filter((id) => id === unkId).length;
    const arabicCharCount = (clean.match(/[\u0600-\u06FF]/g) ?? []).length;
    const englishCharCount = (clean.match(/[A-Za-z]/g) ?? []).length;
    const digitCount = (clean.match(/[0-9\u0660-\u0669]/g) ?? []).length;

    return {
      wordCount: words.length,
      tokenCount: ids.length,
      tokensPerWord: words.length > 0 ? Math.round((ids.length / words.length) * 100) / 100 : 0,
      unknownCount,
      unknownRate: ids.length > 0 ? Math.round((unknownCount / ids.length) * 10000) / 100 : 0,
      arabicCharCount,
      englishCharCount,
      digitCount,
    };
  }

  public serialize(): SerializedTokenizer {
    return {
      version: this.config.version,
      vocabHash: this.vocabHash,
      config: this.config,
      vocab: this.vocab,
      merges: this.merges,
    };
  }

  public static deserialize(data: SerializedTokenizer): ArabicBpeTokenizer {
    if (
      !data ||
      typeof data.version !== 'string' ||
      !data.config ||
      !Array.isArray(data.vocab) ||
      !Array.isArray(data.merges) ||
      data.vocab.length === 0 ||
      data.vocab.some((token) => typeof token !== 'string' || token.length === 0) ||
      new Set(data.vocab).size !== data.vocab.length
    ) {
      throw new Error('Invalid serialized tokenizer: malformed or duplicate vocabulary entries.');
    }

    if (data.vocab.length > data.config.targetVocabSize) {
      throw new Error('Invalid serialized tokenizer: vocabulary exceeds configured target size.');
    }

    const vocabSet = new Set(data.vocab);
    for (const special of Object.values(SPECIAL_TOKENS)) {
      if (!vocabSet.has(special)) {
        throw new Error(`Invalid serialized tokenizer: missing required special token ${special}.`);
      }
    }

    for (const merge of data.merges) {
      if (
        !Array.isArray(merge) ||
        merge.length !== 2 ||
        typeof merge[0] !== 'string' ||
        typeof merge[1] !== 'string' ||
        merge[0].length === 0 ||
        merge[1].length === 0 ||
        !vocabSet.has(merge[0] + merge[1])
      ) {
        throw new Error('Invalid serialized tokenizer: malformed BPE merge table.');
      }
    }

    const tok = new ArabicBpeTokenizer(data.config);
    tok.vocab = [...data.vocab];
    tok.merges = data.merges.map(([a, b]) => [a, b] as [string, string]);
    tok.mergeRanks.clear();
    tok.merges.forEach(([a, b], idx) => {
      tok.mergeRanks.set(`${a}\u0002${b}`, idx);
    });
    tok.rebuildIndex();

    // Accept the previous vocabulary-only fingerprint for safe migration, but
    // always expose the stronger new fingerprint after deserialization.
    const legacyHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({ version: data.config.version, vocab: data.vocab }))
      .digest('hex')
      .slice(0, 16);
    if (data.vocabHash !== tok.vocabHash && data.vocabHash !== legacyHash) {
      throw new Error('Serialized tokenizer fingerprint verification failed.');
    }
    return tok;
  }
}
