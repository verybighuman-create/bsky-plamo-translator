import { DEFAULT_SETTINGS, PLAMO_MODELS, getModelById } from './shared/models.js';

const OFFSCREEN_URL = 'offscreen.html';
const CACHE_MAX_ENTRIES = 800;

let creatingOffscreen = null;
const translationCache = new Map(); // key -> { translatedText, detectedLang }
const inflightRequests = new Map(); // key -> Promise

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set(next);
  notifyAllBskyTabs({ type: 'SETTINGS_UPDATED', settings: next });
  return next;
}

async function notifyAllBskyTabs(message) {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://bsky.app/*' });
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, message).catch(() => {});
      }
    }
  } catch {
    // Ignore tab query failures
  }
}

async function hasOffscreenDocument() {
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) {
    return;
  }
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_URL,
        reasons: ['WORKERS'],
        justification: 'Run local PLaMo 3 Translate GGUF inference via WebGPU/WASM workers.'
      });
      // Give the offscreen module script a brief moment to attach its message listener
      await new Promise((r) => setTimeout(r, 120));
    } catch (err) {
      if (!String(err?.message || '').includes('Only a single offscreen')) {
        throw err;
      }
    } finally {
      creatingOffscreen = null;
    }
  })();

  await creatingOffscreen;
}

async function sendToOffscreen(payload) {
  await ensureOffscreenDocument();
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ target: 'offscreen', ...payload }, (response) => {
      const lastErr = chrome.runtime.lastError;
      if (lastErr) {
        reject(new Error(lastErr.message));
        return;
      }
      resolve(response);
    });
  });
}

function setCacheEntry(key, value) {
  if (translationCache.has(key)) {
    translationCache.delete(key);
  }
  translationCache.set(key, value);
  if (translationCache.size > CACHE_MAX_ENTRIES) {
    const oldestKey = translationCache.keys().next().value;
    translationCache.delete(oldestKey);
  }
}

function detectLanguageChrome(text) {
  return new Promise((resolve) => {
    if (!chrome.i18n?.detectLanguage) {
      resolve(null);
      return;
    }
    chrome.i18n.detectLanguage(text, (result) => {
      if (chrome.runtime.lastError || !result?.languages?.length) {
        resolve(null);
        return;
      }
      const top = result.languages[0];
      resolve({
        code: top.language,
        percentage: top.percentage,
        isReliable: Boolean(result.isReliable)
      });
    });
  });
}

async function handleTranslateRequest({ text, sourceLang }) {
  const settings = await getSettings();
  if (!settings.enabled) {
    return { ok: false, code: 'DISABLED', error: '자동 번역이 꺼져 있습니다.' };
  }
  if (!settings.activeModelId) {
    return {
      ok: false,
      code: 'NO_MODEL',
      error: '확장 프로그램 설정에서 PLaMo 모델을 먼저 다운로드해 주세요.'
    };
  }

  const targetLang = settings.targetLang || 'ko';
  const cacheKey = `${settings.activeModelId}|${targetLang}|${sourceLang || 'auto'}|${text}`;

  if (translationCache.has(cacheKey)) {
    return { ok: true, ...translationCache.get(cacheKey), fromCache: true };
  }

  if (inflightRequests.has(cacheKey)) {
    return inflightRequests.get(cacheKey);
  }

  const promise = (async () => {
    try {
      const res = await sendToOffscreen({
        type: 'TRANSLATE',
        text,
        modelId: settings.activeModelId,
        targetLang,
        sourceLang: sourceLang || null,
        computeMode: settings.computeMode || 'auto'
      });

      if (res?.ok && res.translatedText) {
        const entry = {
          translatedText: res.translatedText,
          modelId: settings.activeModelId
        };
        setCacheEntry(cacheKey, entry);
        return { ok: true, ...entry };
      }
      return res || { ok: false, error: '번역 응답을 받지 못했습니다.' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    } finally {
      inflightRequests.delete(cacheKey);
    }
  })();

  inflightRequests.set(cacheKey, promise);
  return promise;
}

async function getFullState() {
  const settings = await getSettings();
  let engineStatus = null;
  try {
    const res = await sendToOffscreen({ type: 'GET_ENGINE_STATUS' });
    engineStatus = res?.status || null;
  } catch (err) {
    engineStatus = {
      loadedModelId: '',
      loadingModelId: '',
      downloadedModelIds: [],
      downloads: {},
      webgpuSupported: false,
      crossOriginIsolated: false,
      activeBackend: '',
      lastError: err?.message || String(err)
    };
  }

  // Reconcile activeModelId if the saved model was deleted or if a model is downloaded while activeModelId is empty
  const downloaded = engineStatus?.downloadedModelIds || [];
  let effectiveSettings = settings;
  if (settings.activeModelId && !downloaded.includes(settings.activeModelId)) {
    const fallback = downloaded[0] || '';
    effectiveSettings = await saveSettings({ activeModelId: fallback });
  } else if (!settings.activeModelId && downloaded.length > 0) {
    effectiveSettings = await saveSettings({ activeModelId: downloaded[0] });
  }

  return {
    settings: effectiveSettings,
    models: PLAMO_MODELS,
    engine: engineStatus,
    cacheCount: translationCache.size
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message) return false;

  // Handle internal events sent by offscreen.js
  if (message.source === 'offscreen') {
    if (message.type === 'MODEL_DOWNLOADED' && message.payload?.modelId) {
      // Automatically activate the newly downloaded model
      saveSettings({ activeModelId: message.payload.modelId }).then(() => {
        notifyAllBskyTabs({ type: 'MODEL_SWITCHED', modelId: message.payload.modelId });
      });
    }
    return false;
  }

  // Ignore messages targeting offscreen directly
  if (message.target === 'offscreen') return false;

  (async () => {
    try {
      switch (message.type) {
        case 'GET_STATE':
          sendResponse({ ok: true, ...(await getFullState()) });
          break;

        case 'GET_SETTINGS':
          sendResponse({ ok: true, settings: await getSettings() });
          break;

        case 'UPDATE_SETTINGS': {
          const prev = await getSettings();
          const next = await saveSettings(message.patch || {});
          // If computeMode changed while a model is active, reload it with the new backend
          if (
            message.patch?.computeMode &&
            message.patch.computeMode !== prev.computeMode &&
            next.activeModelId
          ) {
            sendToOffscreen({
              type: 'LOAD_MODEL',
              modelId: next.activeModelId,
              computeMode: next.computeMode
            }).catch(() => {});
          }
          sendResponse({ ok: true, settings: next });
          break;
        }

        case 'DOWNLOAD_MODEL': {
          const settings = await getSettings();
          const modelId = message.modelId;
          if (!getModelById(modelId)) {
            sendResponse({ ok: false, error: '알 수 없는 모델입니다.' });
            break;
          }
          // Kick off download in offscreen (runs even if popup closes)
          sendToOffscreen({
            type: 'DOWNLOAD_MODEL',
            modelId,
            computeMode: settings.computeMode || 'auto'
          }).then((res) => {
            if (res?.ok) {
              saveSettings({ activeModelId: modelId }).then(() => {
                notifyAllBskyTabs({ type: 'MODEL_SWITCHED', modelId });
              });
            }
          }).catch(() => {});
          sendResponse({ ok: true, started: true });
          break;
        }

        case 'CANCEL_DOWNLOAD': {
          const res = await sendToOffscreen({
            type: 'CANCEL_DOWNLOAD',
            modelId: message.modelId
          });
          sendResponse(res);
          break;
        }

        case 'SELECT_MODEL': {
          const modelId = message.modelId;
          if (!getModelById(modelId)) {
            sendResponse({ ok: false, error: '알 수 없는 모델입니다.' });
            break;
          }
          const next = await saveSettings({ activeModelId: modelId });
          notifyAllBskyTabs({ type: 'MODEL_SWITCHED', modelId });
          const res = await sendToOffscreen({
            type: 'LOAD_MODEL',
            modelId,
            computeMode: next.computeMode || 'auto'
          });
          sendResponse({ ok: Boolean(res?.ok), settings: next, engine: res?.status, error: res?.error });
          break;
        }

        case 'DELETE_MODEL': {
          const modelId = message.modelId;
          const res = await sendToOffscreen({ type: 'DELETE_MODEL', modelId });
          const settings = await getSettings();
          let updatedSettings = settings;
          if (settings.activeModelId === modelId) {
            const statusRes = await sendToOffscreen({ type: 'GET_ENGINE_STATUS' });
            const remaining = statusRes?.status?.downloadedModelIds || [];
            const fallbackId = remaining[0] || '';
            updatedSettings = await saveSettings({ activeModelId: fallbackId });
            if (fallbackId) {
              sendToOffscreen({
                type: 'LOAD_MODEL',
                modelId: fallbackId,
                computeMode: updatedSettings.computeMode || 'auto'
              }).catch(() => {});
              notifyAllBskyTabs({ type: 'MODEL_SWITCHED', modelId: fallbackId });
            }
          }
          sendResponse({ ok: Boolean(res?.ok), settings: updatedSettings, error: res?.error });
          break;
        }

        case 'DETECT_LANGUAGE': {
          const detected = await detectLanguageChrome(message.text || '');
          sendResponse({ ok: true, detected });
          break;
        }

        case 'TRANSLATE': {
          sendResponse(await handleTranslateRequest(message));
          break;
        }

        case 'CLEAR_CACHE': {
          translationCache.clear();
          notifyAllBskyTabs({ type: 'CACHE_CLEARED' });
          sendResponse({ ok: true, cacheCount: 0 });
          break;
        }

        case 'OPEN_SETTINGS': {
          await chrome.runtime.openOptionsPage();
          sendResponse({ ok: true });
          break;
        }

        default:
          sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true;
});
