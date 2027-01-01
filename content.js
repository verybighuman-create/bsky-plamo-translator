(() => {
  if (window.__BSKY_PLAMO_INITIALIZED__) return;
  window.__BSKY_PLAMO_INITIALIZED__ = true;

  const Lang = window.BskyPlamoLang;

  const NATIVE_TRANSLATE_LABELS = new Set([
    '번역',
    'translate',
    '翻訳',
    '翻译',
    '翻譯',
    'traducir',
    'traduire',
    'übersetzen',
    'traduci',
    'traduzir',
    'перевести',
    'แปล'
  ]);

  const X_TRANSLATE_ICON_SVG = `
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.8" stroke-dasharray="32 10" stroke-linecap="round"/>
      <path d="M4.5 19.5L19.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
  `.trim();

  let settings = {
    enabled: true,
    activeModelId: '',
    targetLang: 'ko',
    hideOriginalTranslateBtn: true,
    computeMode: 'auto'
  };

  // Track processed DOM text nodes -> controller state
  const trackedNodes = new WeakMap();
  const activeRecords = new Set();

  // Remember user's per-post "show original" choice across virtual scroll recycles
  // key: postKey -> boolean (true = user explicitly wants original shown)
  const userOriginalPrefs = new Map();

  // Viewport visibility tracking
  let intersectionObserver = null;
  let scanScheduled = false;

  // Theme detection (Bluesky supports light, dim, dark)
  function syncThemeClass() {
    const bg = getComputedStyle(document.body || document.documentElement).backgroundColor;
    const match = bg && bg.match(/\d+/g);
    let isDark = false;
    if (match && match.length >= 3) {
      const r = Number(match[0]);
      const g = Number(match[1]);
      const b = Number(match[2]);
      const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      isDark = luminance < 0.5;
    }
    document.documentElement.classList.toggle('bsky-plamo-dark', isDark);
    document.documentElement.classList.toggle('bsky-plamo-light', !isDark);
    document.documentElement.classList.toggle(
      'bsky-plamo-hide-native',
      Boolean(settings.hideOriginalTranslateBtn)
    );
  }

  /**
   * Hide Bluesky's built-in "번역" / "Translate" button AND its empty wrapper View
   * so no vertical spacing gap remains below posts.
   */
  function hideNativeTranslateButtons(root = document) {
    if (!settings.hideOriginalTranslateBtn) return;

    const candidates = root.querySelectorAll(
      '[data-testid^="feedItem-by-"] [role="link"], ' +
      '[data-testid^="postThreadItem-by-"] [role="link"], ' +
      '[data-testid="contentHider-post"] [role="link"], ' +
      '[data-testid^="feedItem-by-"] [role="button"], ' +
      '[data-testid^="postThreadItem-by-"] [role="button"]'
    );

    for (const el of candidates) {
      if (el.closest('.bsky-plamo-bar') || el.closest('.bsky-plamo-translated')) continue;

      const ariaLabel = (el.getAttribute('aria-label') || '').trim().toLowerCase();
      const textContent = (el.textContent || '').trim().toLowerCase();
      if (
        (ariaLabel && NATIVE_TRANSLATE_LABELS.has(ariaLabel)) ||
        (textContent && NATIVE_TRANSLATE_LABELS.has(textContent) && el.childElementCount <= 1)
      ) {
        el.classList.add('bsky-plamo-native-hidden');
        // Collapse the immediate wrapper div if it only contains this translate button
        const parent = el.parentElement;
        if (
          parent &&
          parent.tagName === 'DIV' &&
          parent.children.length === 1 &&
          !parent.getAttribute('data-testid')
        ) {
          parent.classList.add('bsky-plamo-native-hidden');
        }
      }
    }
  }

  function restoreNativeTranslateButtons() {
    for (const el of document.querySelectorAll('.bsky-plamo-native-hidden')) {
      el.classList.remove('bsky-plamo-native-hidden');
    }
  }

  /**
   * Extract clean post text while preserving line breaks and separating
   * Bluesky's thread numbering suffix badge (e.g. "1/2").
   */
  function extractPostText(el) {
    let threadBadgeText = '';

    function walk(node) {
      if (!node) return '';
      if (node.nodeType === Node.TEXT_NODE) {
        return node.nodeValue || '';
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return '';

      const tag = node.tagName;
      if (tag === 'BR') return '\n';

      // Detect Bluesky ThreadItemPostNumber badge (e.g. "1/2", "3/10")
      const rawText = (node.textContent || '').trim();
      if (
        /^\d+\/\d+$/.test(rawText) &&
        node !== el &&
        node.tagName !== 'A' &&
        node.querySelectorAll('a').length === 0
      ) {
        threadBadgeText = rawText;
        return '';
      }

      let out = '';
      for (const child of node.childNodes) {
        out += walk(child);
      }
      return out;
    }

    const text = walk(el)
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return { text, threadBadgeText };
  }

  function computePostKey(el, text) {
    const container = el.closest('[data-testid^="feedItem-by-"], [data-testid^="postThreadItem-by-"]');
    let anchorHint = '';
    if (container) {
      const postLink = container.querySelector('a[href*="/post/"]');
      if (postLink) {
        anchorHint = postLink.getAttribute('href') || '';
      } else {
        anchorHint = container.getAttribute('data-testid') || '';
      }
    }
    // Simple deterministic hash of text
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    }
    return `${anchorHint}#${hash}`;
  }

  /**
   * Find all Bluesky post text DOM elements across Timeline, Threads, Profiles, and Quote Embeds.
   */
  function findPostTextElements(root = document) {
    const found = new Set();

    // 1. Primary: explicit testID="postText" (FeedItem, Post, etc.)
    for (const el of root.querySelectorAll('[data-testid="postText"]')) {
      if (isValidPostTextNode(el)) {
        found.add(el);
      }
    }

    // 2. Secondary: Thread items (ThreadItemAnchor, ThreadItemPost, ThreadItemTreePost)
    //    and Quote Embeds use RichText with data-word-wrap="1" without testID="postText".
    const richTextCandidates = root.querySelectorAll(
      '[data-testid^="postThreadItem-by-"] div[data-word-wrap="1"], ' +
      '[data-testid^="feedItem-by-"] div[data-word-wrap="1"]'
    );
    for (const el of richTextCandidates) {
      if (found.has(el)) continue;
      if (isValidPostTextNode(el)) {
        found.add(el);
      }
    }

    return Array.from(found);
  }

  function isValidPostTextNode(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.closest('.bsky-plamo-bar') || el.closest('.bsky-plamo-translated')) return false;
    // Skip nested word-wrap elements inside another RichText block
    const parentWordWrap = el.parentElement?.closest('[data-word-wrap="1"], [data-testid="postText"]');
    if (parentWordWrap && parentWordWrap !== el) return false;
    // Skip profile bios, composer inputs, or non-post UI
    if (
      el.closest('[contenteditable="true"]') ||
      el.closest('[data-testid="profileHeaderDescription"]') ||
      el.closest('nav')
    ) {
      return false;
    }
    return true;
  }

  function copyTypographyStyles(sourceEl, targetEl) {
    const cs = getComputedStyle(sourceEl);
    targetEl.style.fontFamily = cs.fontFamily;
    targetEl.style.fontSize = cs.fontSize;
    targetEl.style.fontWeight = cs.fontWeight;
    targetEl.style.lineHeight = cs.lineHeight;
    targetEl.style.letterSpacing = cs.letterSpacing;
    targetEl.style.color = cs.color;
  }

  /**
   * Safely render translated text with clickable URLs, #hashtags, and @mentions
   * using pure DOM nodes (no innerHTML).
   */
  function renderTranslatedContent(container, translatedText, threadBadgeText) {
    container.textContent = '';

    const tokenRegex = /(https?:\/\/[^\s<>()]+|(?:^|(?<=\s))#[a-zA-Z0-9_\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+|(?:^|(?<=\s))@[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,})/g;
    let lastIndex = 0;
    let match;

    while ((match = tokenRegex.exec(translatedText)) !== null) {
      if (match.index > lastIndex) {
        container.appendChild(document.createTextNode(translatedText.slice(lastIndex, match.index)));
      }
      const token = match[0];
      const a = document.createElement('a');
      a.className = 'bsky-plamo-link';
      a.textContent = token;

      if (token.startsWith('http://') || token.startsWith('https://')) {
        a.href = token;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      } else if (token.startsWith('#')) {
        a.href = `/hashtag/${encodeURIComponent(token.slice(1))}`;
      } else if (token.startsWith('@')) {
        a.href = `/profile/${encodeURIComponent(token.slice(1))}`;
      }

      a.addEventListener('click', (e) => {
        e.stopPropagation();
      });
      container.appendChild(a);
      lastIndex = match.index + token.length;
    }

    if (lastIndex < translatedText.length) {
      container.appendChild(document.createTextNode(translatedText.slice(lastIndex)));
    }

    if (threadBadgeText) {
      const badge = document.createElement('span');
      badge.className = 'bsky-plamo-thread-num';
      badge.textContent = threadBadgeText;
      container.appendChild(badge);
    }
  }

  function stopPostNavigation(e) {
    e.preventDefault();
    e.stopPropagation();
  }

  /**
   * Detect source language using fast script heuristics + chrome.i18n.detectLanguage refinement.
   */
  async function detectPostLanguage(text) {
    const heuristic = Lang.detectScriptLanguage(text);
    if (heuristic.skip) {
      return { skip: true, code: null };
    }

    if (heuristic.confident && heuristic.code) {
      return { skip: false, code: heuristic.code };
    }

    // Refine Latin/Han/Arabic/Cyrillic scripts via chrome.i18n.detectLanguage in background
    try {
      const cleaned = Lang.stripNonLinguisticTokens(text) || text;
      const res = await chrome.runtime.sendMessage({
        type: 'DETECT_LANGUAGE',
        text: cleaned
      });
      const detected = res?.detected;
      if (detected?.code && detected.code !== 'und') {
        // Guard: if heuristic saw pure Hanzi and Chrome returns 'ja' vs 'zh', trust Chrome
        // Guard: if text has zero Hangul but Chrome somehow guesses 'ko', fallback to heuristic
        if (detected.code.startsWith('ko') && !/[\uac00-\ud7af]/.test(text)) {
          return { skip: false, code: heuristic.code || 'en' };
        }
        return { skip: false, code: detected.code.toLowerCase() };
      }
    } catch {
      // Ignore background disconnect
    }

    return { skip: false, code: heuristic.code || null };
  }

  function createRecord(el, text, threadBadgeText) {
    const postKey = computePostKey(el, text);

    const bar = document.createElement('div');
    bar.className = 'bsky-plamo-bar';
    bar.setAttribute('data-bsky-plamo-bar', '1');
    // Prevent clicks on the bar area from opening the post detail page
    bar.addEventListener('click', (e) => e.stopPropagation());
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.addEventListener('mousedown', (e) => e.stopPropagation());

    const iconWrap = document.createElement('span');
    iconWrap.className = 'bsky-plamo-icon';
    iconWrap.innerHTML = X_TRANSLATE_ICON_SVG;

    const langSpan = document.createElement('span');
    langSpan.className = 'bsky-plamo-lang';

    const actionArea = document.createElement('span');

    bar.appendChild(iconWrap);
    bar.appendChild(langSpan);
    bar.appendChild(actionArea);

    const translatedEl = document.createElement('div');
    translatedEl.className = 'bsky-plamo-translated';
    translatedEl.setAttribute('data-bsky-plamo-translated', '1');
    translatedEl.hidden = true;
    copyTypographyStyles(el, translatedEl);

    // Insert bar right BEFORE the original postText element, and translatedEl right AFTER it
    el.parentNode.insertBefore(bar, el);
    el.parentNode.insertBefore(translatedEl, el.nextSibling);

    const record = {
      el,
      bar,
      langSpan,
      actionArea,
      translatedEl,
      text,
      threadBadgeText,
      postKey,
      detectedLang: null,
      translatedText: null,
      status: 'pending', // 'pending' | 'loading' | 'done' | 'error' | 'no_model'
      showingOriginal: Boolean(userOriginalPrefs.get(postKey)),
      errorMessage: ''
    };

    trackedNodes.set(el, record);
    activeRecords.add(record);
    return record;
  }

  function destroyRecord(record) {
    if (!record) return;
    try {
      intersectionObserver?.unobserve(record.el);
      record.el.classList.remove('bsky-plamo-hidden-original');
      record.bar?.remove();
      record.translatedEl?.remove();
    } catch {
      // Node might already be detached
    }
    trackedNodes.delete(record.el);
    activeRecords.delete(record);
  }

  function renderRecordUI(record) {
    if (!record.el.isConnected) {
      destroyRecord(record);
      return;
    }

    const langName = Lang.getKoreanLangName(record.detectedLang);
    record.langSpan.textContent = `원문 언어 ${langName}`;
    record.actionArea.textContent = '';

    if (record.status === 'loading' || record.status === 'pending') {
      // Keep original visible while translating so the post is never blank
      record.el.classList.remove('bsky-plamo-hidden-original');
      record.translatedEl.hidden = true;

      const loadingSpan = document.createElement('span');
      loadingSpan.className = 'bsky-plamo-status-loading';

      const spinner = document.createElement('span');
      spinner.className = 'bsky-plamo-spinner';
      const label = document.createElement('span');
      label.textContent = '번역 중...';

      loadingSpan.appendChild(spinner);
      loadingSpan.appendChild(label);
      record.actionArea.appendChild(loadingSpan);
      return;
    }

    if (record.status === 'no_model') {
      record.el.classList.remove('bsky-plamo-hidden-original');
      record.translatedEl.hidden = true;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bsky-plamo-toggle';
      btn.textContent = 'PLaMo 모델 다운로드';
      btn.title = '확장 프로그램 설정에서 PLaMo 번역 모델을 다운로드하세요.';
      btn.addEventListener('pointerdown', stopPostNavigation);
      btn.addEventListener('mousedown', stopPostNavigation);
      btn.addEventListener('click', (e) => {
        stopPostNavigation(e);
        chrome.runtime.sendMessage({ type: 'OPEN_SETTINGS' }).catch(() => {});
      });
      record.actionArea.appendChild(btn);
      return;
    }

    if (record.status === 'error') {
      record.el.classList.remove('bsky-plamo-hidden-original');
      record.translatedEl.hidden = true;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bsky-plamo-toggle is-error';
      btn.textContent = '번역 실패 · 재시도';
      btn.title = record.errorMessage || '다시 시도';
      btn.addEventListener('pointerdown', stopPostNavigation);
      btn.addEventListener('mousedown', stopPostNavigation);
      btn.addEventListener('click', (e) => {
        stopPostNavigation(e);
        translateRecord(record, true);
      });
      record.actionArea.appendChild(btn);
      return;
    }

    if (record.status === 'done' && record.translatedText) {
      copyTypographyStyles(record.el, record.translatedEl);
      renderTranslatedContent(record.translatedEl, record.translatedText, record.threadBadgeText);

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'bsky-plamo-toggle';

      if (record.showingOriginal) {
        record.el.classList.remove('bsky-plamo-hidden-original');
        record.translatedEl.hidden = true;
        toggleBtn.textContent = '번역 보기';
        toggleBtn.setAttribute('aria-pressed', 'false');
      } else {
        record.el.classList.add('bsky-plamo-hidden-original');
        record.translatedEl.hidden = false;
        toggleBtn.textContent = '원본 보기';
        toggleBtn.setAttribute('aria-pressed', 'true');
      }

      toggleBtn.addEventListener('pointerdown', stopPostNavigation);
      toggleBtn.addEventListener('mousedown', stopPostNavigation);
      toggleBtn.addEventListener('click', (e) => {
        stopPostNavigation(e);
        // Toggle ONLY this clicked post
        record.showingOriginal = !record.showingOriginal;
        userOriginalPrefs.set(record.postKey, record.showingOriginal);
        renderRecordUI(record);
      });

      record.actionArea.appendChild(toggleBtn);
    }
  }

  async function translateRecord(record, force = false) {
    if (!record || !record.el.isConnected) return;
    if (!settings.enabled) return;
    if (!force && (record.status === 'loading' || record.status === 'done')) return;

    if (!settings.activeModelId) {
      record.status = 'no_model';
      renderRecordUI(record);
      return;
    }

    record.status = 'loading';
    record.errorMessage = '';
    renderRecordUI(record);

    const sourceLangForPlamo = Lang.toPlamoLangCode(record.detectedLang);

    try {
      const res = await chrome.runtime.sendMessage({
        type: 'TRANSLATE',
        text: record.text,
        sourceLang: sourceLangForPlamo
      });

      if (!record.el.isConnected) return;

      if (res?.ok && res.translatedText) {
        record.translatedText = res.translatedText;
        record.status = 'done';
        renderRecordUI(record);
      } else if (res?.code === 'NO_MODEL') {
        record.status = 'no_model';
        renderRecordUI(record);
      } else if (res?.code === 'DISABLED') {
        destroyRecord(record);
      } else {
        record.status = 'error';
        record.errorMessage = res?.error || '번역 실패';
        renderRecordUI(record);
      }
    } catch (err) {
      if (!record.el.isConnected) return;
      record.status = 'error';
      record.errorMessage = err?.message || '확장 프로그램 연결 오류';
      renderRecordUI(record);
    }
  }

  async function inspectAndTrackElement(el) {
    if (!settings.enabled) return;
    if (!el.isConnected) return;

    const { text, threadBadgeText } = extractPostText(el);
    if (!text) return;

    const existing = trackedNodes.get(el);
    if (existing) {
      // If React recycled this DOM node for a different post's text, re-initialize it
      if (existing.text === text) return;
      destroyRecord(existing);
    }

    // Mark temporarily to avoid duplicate async detections on the same element
    if (el.dataset.bskyPlamoChecking === text) return;
    el.dataset.bskyPlamoChecking = text;

    const langInfo = await detectPostLanguage(text);
    delete el.dataset.bskyPlamoChecking;

    if (!el.isConnected || !settings.enabled) return;
    if (langInfo.skip) return;

    // Skip posts already written in the user's target language (default: Korean)
    if (Lang.isSameLanguage(langInfo.code, settings.targetLang)) {
      return;
    }

    // Re-check in case another pass already tracked it
    if (trackedNodes.has(el)) return;

    const record = createRecord(el, text, threadBadgeText);
    record.detectedLang = langInfo.code;
    renderRecordUI(record);

    // Observe viewport entry so visible timeline posts translate immediately
    if (intersectionObserver) {
      intersectionObserver.observe(el);
    } else {
      translateRecord(record);
    }
  }

  function scanPage() {
    scanScheduled = false;
    syncThemeClass();

    // Clean up detached records
    for (const record of Array.from(activeRecords)) {
      if (!record.el.isConnected) {
        destroyRecord(record);
      }
    }

    if (settings.hideOriginalTranslateBtn) {
      hideNativeTranslateButtons(document);
    }

    if (!settings.enabled) return;

    const postElements = findPostTextElements(document);
    for (const el of postElements) {
      inspectAndTrackElement(el);
    }
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(scanPage);
  }

  function clearAllTranslations() {
    for (const record of Array.from(activeRecords)) {
      destroyRecord(record);
    }
  }

  function retranslateAllVisible() {
    for (const record of Array.from(activeRecords)) {
      if (!record.el.isConnected) {
        destroyRecord(record);
        continue;
      }
      record.translatedText = null;
      record.status = 'pending';
      renderRecordUI(record);
      translateRecord(record, true);
    }
    scheduleScan();
  }

  function initObservers() {
    intersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const record = trackedNodes.get(entry.target);
          if (record && (record.status === 'pending' || record.status === 'no_model')) {
            intersectionObserver.unobserve(entry.target);
            translateRecord(record);
          }
        }
      },
      {
        rootMargin: '220px 0px 320px 0px',
        threshold: 0.01
      }
    );

    const mutationObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.addedNodes && m.addedNodes.length > 0) {
          scheduleScan();
          return;
        }
      }
    });

    mutationObserver.observe(document.documentElement, {
      childList: true,
      subtree: true
    });

    // Re-sync theme when Bluesky toggles light/dim/dark mode
    const themeObserver = new MutationObserver(() => syncThemeClass());
    if (document.documentElement) {
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style']
      });
    }
    if (document.body) {
      themeObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['class', 'style']
      });
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (!message) return;

    if (message.type === 'SETTINGS_UPDATED' && message.settings) {
      const prev = settings;
      settings = { ...settings, ...message.settings };
      syncThemeClass();

      if (!settings.hideOriginalTranslateBtn) {
        restoreNativeTranslateButtons();
      } else {
        hideNativeTranslateButtons(document);
      }

      if (!settings.enabled) {
        clearAllTranslations();
      } else if (
        !prev.enabled ||
        prev.targetLang !== settings.targetLang ||
        prev.activeModelId !== settings.activeModelId
      ) {
        if (prev.targetLang !== settings.targetLang) {
          clearAllTranslations();
          scheduleScan();
        } else {
          retranslateAllVisible();
        }
      }
    } else if (message.type === 'MODEL_SWITCHED') {
      settings.activeModelId = message.modelId || settings.activeModelId;
      if (settings.enabled) {
        retranslateAllVisible();
      }
    } else if (message.type === 'CACHE_CLEARED') {
      if (settings.enabled) {
        retranslateAllVisible();
      }
    }
  });

  async function bootstrap() {
    try {
      const res = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
      if (res?.ok && res.settings) {
        settings = { ...settings, ...res.settings };
      }
    } catch {
      // Use defaults if background isn't ready yet
    }

    syncThemeClass();
    initObservers();
    scheduleScan();
  }

  bootstrap();
})();
