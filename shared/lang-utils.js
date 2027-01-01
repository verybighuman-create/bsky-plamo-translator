/**
 * Language name mappings and lightweight script-based language helpers
 * shared by content scripts (classic script) and loaded in browsers.
 */
(function initLangUtils(globalObj) {
  const LANG_DISPLAY_KO = {
    ja: '일본어',
    en: '영어',
    ko: '한국어',
    zh: '중국어',
    'zh-hans': '중국어',
    'zh-hant': '중국어',
    'zh-cn': '중국어',
    'zh-tw': '중국어',
    es: '스페인어',
    fr: '프랑스어',
    de: '독일어',
    it: '이탈리아어',
    pt: '포르투갈어',
    ru: '러시아어',
    ar: '아랍어',
    th: '태국어',
    vi: '베트남어',
    id: '인도네시아어',
    ms: '말레이어',
    tl: '타갈로그어',
    nl: '네덜란드어',
    pl: '폴란드어',
    uk: '우크라이나어',
    tr: '터키어',
    hi: '힌디어',
    bn: '벵골어',
    ta: '타밀어',
    te: '텔루구어',
    fa: '페르시아어',
    he: '히브리어',
    sv: '스웨덴어',
    no: '노르웨이어',
    da: '덴마크어',
    fi: '핀란드어',
    cs: '체코어',
    sk: '슬로바키아어',
    hu: '헝가리어',
    ro: '루마니아어',
    bg: '불가리아어',
    hr: '크로아티아어',
    sr: '세르비아어',
    sl: '슬로베니아어',
    ca: '카탈루냐어',
    eu: '바스크어',
    et: '에스토니아어',
    lt: '리투아니아어',
    lv: '라트비아어',
    ka: '조지아어',
    hy: '아르메니아어',
    kk: '카자흐어',
    uz: '우즈베크어',
    km: '크메르어',
    my: '미얀마어',
    ne: '네팔어',
    si: '싱할라어',
    sw: '스와힐리어',
    ur: '우르두어',
    el: '그리스어'
  };

  /**
   * Languages supported natively by PLaMo 3 Translate (53 languages).
   */
  const PLAMO_SUPPORTED_CODES = new Set([
    'ar', 'az', 'be', 'bg', 'bn', 'ca', 'ceb', 'de', 'en', 'es', 'et', 'eu',
    'fa', 'fr', 'gu', 'he', 'hi', 'hr', 'hu', 'hy', 'id', 'it', 'ja', 'jv',
    'ka', 'kk', 'km', 'ko', 'lt', 'lv', 'ml', 'mr', 'ms', 'my', 'ne', 'nl',
    'pa', 'pl', 'ru', 'si', 'sk', 'sl', 'sr', 'sw', 'ta', 'te', 'th', 'tl',
    'ur', 'uz', 'vi', 'zh', 'zh-hans', 'zh-hant'
  ]);

  function getKoreanLangName(code) {
    if (!code) return '외국어';
    const lower = code.toLowerCase();
    if (LANG_DISPLAY_KO[lower]) return LANG_DISPLAY_KO[lower];
    const base = lower.split('-')[0];
    return LANG_DISPLAY_KO[base] || code.toUpperCase();
  }

  /**
   * Strip URLs, @mentions, hashtags, pure numbers, punctuation, and emojis
   * to inspect the actual natural-language content of a Bluesky post.
   */
  function stripNonLinguisticTokens(text) {
    return (text || '')
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/(?:^|\s)@[a-zA-Z0-9._-]+/g, ' ')
      .replace(/(?:^|\s)#[a-zA-Z0-9_\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g, ' ')
      .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, ' ')
      .replace(/[0-9.,!?;:'"()\[\]{}\-_+=<>/@#$%^&*~`|\\…·•。、「」『』【】（）！？：；〜～—–]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Fast Unicode script heuristic for instant filtering & high-confidence detection
   * (especially accurate for Korean, Japanese, Chinese, Thai, Cyrillic, Arabic, etc.).
   */
  function detectScriptLanguage(rawText) {
    const cleaned = stripNonLinguisticTokens(rawText);
    // Also consider hashtag body text if main body is empty (e.g., "#羊毛フェルト")
    const effective = cleaned || (rawText || '')
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(/(?:^|\s)@[a-zA-Z0-9._-]+/g, ' ')
      .replace(/[#\s\d.,!?;:'"()\[\]{}\-_+=<>/@#$%^&*~`|\\…·•。、「」『』【】（）！？：；〜～—–\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '');

    if (!effective || effective.length < 2) {
      // Allow single-character Japanese/Chinese/Korean words if meaningful?
      // Single kanji/kana like "草" or "良" can be translated, single Latin char usually shouldn't.
      if (effective && /[\u3040-\u30ff\u3400-\u9fff]/.test(effective)) {
        // continue
      } else {
        return { code: null, skip: true, reason: 'no_text' };
      }
    }

    const hangul = (effective.match(/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/g) || []).length;
    const kana = (effective.match(/[\u3040-\u309f\u30a0-\u30ff\uff66-\uff9f]/g) || []).length;
    const han = (effective.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
    const latin = (effective.match(/[A-Za-z\u00c0-\u024f]/g) || []).length;
    const cyrillic = (effective.match(/[\u0400-\u04ff]/g) || []).length;
    const arabic = (effective.match(/[\u0600-\u06ff]/g) || []).length;
    const thai = (effective.match(/[\u0e00-\u0e7f]/g) || []).length;
    const devanagari = (effective.match(/[\u0900-\u097f]/g) || []).length;
    const hebrew = (effective.match(/[\u0590-\u05ff]/g) || []).length;
    const greek = (effective.match(/[\u0370-\u03ff]/g) || []).length;

    const total = hangul + kana + han + latin + cyrillic + arabic + thai + devanagari + hebrew + greek;
    if (total === 0) {
      return { code: null, skip: true, reason: 'symbols_only' };
    }

    // Japanese: presence of Hiragana/Katakana is an unmistakable signal
    if (kana > 0 && (kana + han) >= hangul) {
      return { code: 'ja', confident: true };
    }
    // Korean: Hangul dominant
    if (hangul > 0 && hangul / total >= 0.45) {
      return { code: 'ko', confident: true };
    }
    // Pure Hanzi (Chinese or short Kanji-only Japanese — let detector refine if needed, default zh/ja)
    if (han > 0 && kana === 0 && hangul === 0 && han / total >= 0.4) {
      return { code: 'zh', confident: false };
    }
    if (thai / total >= 0.4) return { code: 'th', confident: true };
    if (arabic / total >= 0.4) return { code: 'ar', confident: false };
    if (cyrillic / total >= 0.4) return { code: 'ru', confident: false };
    if (devanagari / total >= 0.4) return { code: 'hi', confident: false };
    if (hebrew / total >= 0.4) return { code: 'he', confident: true };
    if (greek / total >= 0.4) return { code: 'el', confident: true };

    // Latin scripts (en, es, fr, de, pt, id, vi, etc.) -> refine with chrome.i18n.detectLanguage
    if (latin / total >= 0.4) {
      return { code: 'en', confident: false };
    }

    return { code: null, confident: false };
  }

  function isSameLanguage(detectedCode, targetLang) {
    if (!detectedCode || !targetLang) return false;
    const d = detectedCode.toLowerCase().split('-')[0];
    const t = targetLang.toLowerCase().split('-')[0];
    return d === t;
  }

  function toPlamoLangCode(code) {
    if (!code) return null;
    const lower = code.toLowerCase();
    if (lower === 'zh-cn' || lower === 'zh-sg') return 'zh-hans';
    if (lower === 'zh-tw' || lower === 'zh-hk') return 'zh-hant';
    if (PLAMO_SUPPORTED_CODES.has(lower)) return lower;
    const base = lower.split('-')[0];
    if (PLAMO_SUPPORTED_CODES.has(base)) return base;
    return null;
  }

  globalObj.BskyPlamoLang = {
    LANG_DISPLAY_KO,
    getKoreanLangName,
    stripNonLinguisticTokens,
    detectScriptLanguage,
    isSameLanguage,
    toPlamoLangCode
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
