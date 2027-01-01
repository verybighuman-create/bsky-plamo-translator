import { Wllama, LoggerWithoutDebug } from './vendor/wllama/index.js';
import { PLAMO_MODELS, getModelById, getModelByUrl } from './shared/models.js';

const WLLAMA_PATHS = {
  default: chrome.runtime.getURL('vendor/wllama/wllama.wasm')
};

const wllama = new Wllama(WLLAMA_PATHS, {
  allowOffline: true,
  logger: LoggerWithoutDebug,
  parallelDownloads: 2
});

const state = {
  loadedModelId: '',
  loadedComputeMode: 'auto',
  loadingModelId: '',
  lastError: '',
  // Map<modelId, { loaded, total, percent, status }>
  downloads: new Map(),
  // Map<modelId, AbortController>
  downloadControllers: new Map()
};

let loadPromise = null;
let loadPromiseKey = '';

// Simple concurrency limiter for inference slots (matches n_parallel: 2)
let activeInferences = 0;
const MAX_CONCURRENT_INFERENCE = 2;
const inferenceWaiters = [];

function acquireSlot() {
  if (activeInferences < MAX_CONCURRENT_INFERENCE) {
    activeInferences++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    inferenceWaiters.push(resolve);
  });
}

function releaseSlot() {
  const next = inferenceWaiters.shift();
  if (next) {
    next();
  } else {
    activeInferences = Math.max(0, activeInferences - 1);
  }
}

async function getDownloadedModelIds() {
  try {
    const cachedModels = await wllama.modelManager.getModels();
    const ids = [];
    for (const m of cachedModels) {
      const meta = getModelByUrl(m.url);
      if (meta) {
        ids.push(meta.id);
      }
    }
    return ids;
  } catch (err) {
    console.warn('[PLaMo Offscreen] getModels failed:', err);
    return [];
  }
}

function serializeDownloads() {
  const obj = {};
  for (const [id, info] of state.downloads.entries()) {
    obj[id] = { ...info };
  }
  return obj;
}

async function buildStatusPayload() {
  const downloadedModelIds = await getDownloadedModelIds();
  let backendLabel = 'WASM (CPU)';
  if (state.loadedModelId) {
    if (state.loadedComputeMode === 'cpu') {
      backendLabel = self.crossOriginIsolated ? 'WASM 멀티스레드 (CPU)' : 'WASM (CPU)';
    } else if (wllama.isSupportWebGPU()) {
      backendLabel = 'WebGPU + WASM';
    } else {
      backendLabel = self.crossOriginIsolated ? 'WASM 멀티스레드 (CPU)' : 'WASM (CPU)';
    }
  }
  return {
    loadedModelId: state.loadedModelId,
    loadingModelId: state.loadingModelId,
    downloadedModelIds,
    downloads: serializeDownloads(),
    webgpuSupported: wllama.isSupportWebGPU(),
    crossOriginIsolated: Boolean(self.crossOriginIsolated),
    activeBackend: backendLabel,
    lastError: state.lastError
  };
}

function broadcastEvent(type, payload) {
  try {
    chrome.runtime.sendMessage({ source: 'offscreen', type, payload }).catch(() => {});
  } catch {
    // Ignore when no listeners (e.g. popup closed)
  }
}

async function ensureModelLoaded(modelId, computeMode = 'auto') {
  const modelMeta = getModelById(modelId);
  if (!modelMeta) {
    throw new Error('알 수 없는 PLaMo 모델입니다.');
  }

  if (
    state.loadedModelId === modelId &&
    state.loadedComputeMode === computeMode &&
    wllama.isModelLoaded()
  ) {
    return;
  }

  const key = `${modelId}:${computeMode}`;
  if (loadPromise && loadPromiseKey === key) {
    return loadPromise;
  }

  loadPromiseKey = key;
  loadPromise = (async () => {
    state.loadingModelId = modelId;
    state.lastError = '';
    broadcastEvent('ENGINE_STATUS', await buildStatusPayload());

    try {
      // Wait for any in-flight translations to settle before swapping model
      while (activeInferences > 0) {
        await new Promise((r) => setTimeout(r, 80));
      }

      if (wllama.isModelLoaded()) {
        await wllama.exit();
      }
      state.loadedModelId = '';

      const cachedModels = await wllama.modelManager.getModels();
      const cached = cachedModels.find((m) => m.url === modelMeta.url);
      if (!cached) {
        throw new Error('모델이 아직 다운로드되지 않았습니다. 설정에서 먼저 다운로드해주세요.');
      }

      const useCpuOnly = computeMode === 'cpu';
      await wllama.loadModel(cached, {
        n_ctx: 2048,
        n_parallel: MAX_CONCURRENT_INFERENCE,
        kv_unified: true,
        jinja: true,
        prefill_assistant: false,
        n_gpu_layers: useCpuOnly ? 0 : 99999
      });

      state.loadedModelId = modelId;
      state.loadedComputeMode = computeMode;
      state.loadingModelId = '';
      state.lastError = '';
      broadcastEvent('ENGINE_STATUS', await buildStatusPayload());
    } catch (err) {
      state.loadedModelId = '';
      state.loadingModelId = '';
      state.lastError = err?.message || String(err);
      broadcastEvent('ENGINE_STATUS', await buildStatusPayload());
      throw err;
    } finally {
      if (loadPromiseKey === key) {
        loadPromise = null;
        loadPromiseKey = '';
      }
    }
  })();

  return loadPromise;
}

async function handleDownloadModel(modelId, computeMode = 'auto') {
  const modelMeta = getModelById(modelId);
  if (!modelMeta) {
    return { ok: false, error: '알 수 없는 모델입니다.' };
  }

  if (state.downloads.has(modelId)) {
    return { ok: true, alreadyDownloading: true };
  }

  const controller = new AbortController();
  state.downloadControllers.set(modelId, controller);
  state.downloads.set(modelId, {
    loaded: 0,
    total: modelMeta.sizeBytes,
    percent: 0,
    status: 'downloading'
  });
  state.lastError = '';
  broadcastEvent('ENGINE_STATUS', await buildStatusPayload());

  let lastBroadcastTime = 0;

  try {
    await wllama.modelManager.downloadModel(modelMeta.url, {
      signal: controller.signal,
      connections: 4,
      retries: 5,
      progressCallback: ({ loaded, total }) => {
        const effectiveTotal = total > 0 ? total : modelMeta.sizeBytes;
        const percent = effectiveTotal > 0
          ? Math.min(99, Math.round((loaded / effectiveTotal) * 100))
          : 0;
        state.downloads.set(modelId, {
          loaded,
          total: effectiveTotal,
          percent,
          status: 'downloading'
        });

        const now = Date.now();
        if (now - lastBroadcastTime >= 220) {
          lastBroadcastTime = now;
          broadcastEvent('DOWNLOAD_PROGRESS', {
            modelId,
            loaded,
            total: effectiveTotal,
            percent,
            status: 'downloading'
          });
        }
      }
    });

    state.downloads.set(modelId, {
      loaded: modelMeta.sizeBytes,
      total: modelMeta.sizeBytes,
      percent: 100,
      status: 'loading'
    });
    broadcastEvent('DOWNLOAD_PROGRESS', {
      modelId,
      loaded: modelMeta.sizeBytes,
      total: modelMeta.sizeBytes,
      percent: 100,
      status: 'loading'
    });

    // Notify background to auto-activate this model immediately
    broadcastEvent('MODEL_DOWNLOADED', { modelId });

    state.downloads.delete(modelId);
    state.downloadControllers.delete(modelId);

    // Automatically load the freshly downloaded model into the engine
    await ensureModelLoaded(modelId, computeMode);

    return { ok: true, modelId };
  } catch (err) {
    state.downloads.delete(modelId);
    state.downloadControllers.delete(modelId);

    const aborted = controller.signal.aborted || err?.name === 'AbortError';
    if (!aborted) {
      state.lastError = err?.message || String(err);
    }
    broadcastEvent('ENGINE_STATUS', await buildStatusPayload());
    return {
      ok: false,
      aborted,
      error: aborted ? '다운로드가 취소되었습니다.' : (err?.message || String(err))
    };
  }
}

function handleCancelDownload(modelId) {
  const controller = state.downloadControllers.get(modelId);
  if (controller) {
    controller.abort();
    state.downloadControllers.delete(modelId);
    state.downloads.delete(modelId);
    return { ok: true };
  }
  return { ok: false, error: '진행 중인 다운로드가 없습니다.' };
}

async function handleDeleteModel(modelId) {
  const modelMeta = getModelById(modelId);
  if (!modelMeta) {
    return { ok: false, error: '알 수 없는 모델입니다.' };
  }

  // Cancel active download if any
  if (state.downloadControllers.has(modelId)) {
    handleCancelDownload(modelId);
  }

  // Unload if this model is currently loaded
  if (state.loadedModelId === modelId && wllama.isModelLoaded()) {
    while (activeInferences > 0) {
      await new Promise((r) => setTimeout(r, 80));
    }
    await wllama.exit();
    state.loadedModelId = '';
  }

  // Remove from OPFS cache (both valid & partial files matching URL)
  const cachedModels = await wllama.modelManager.getModels({ includeInvalid: true });
  for (const m of cachedModels) {
    if (m.url === modelMeta.url) {
      await m.remove();
    }
  }
  // Also purge any stray partial files for this URL
  try {
    const entries = await wllama.cacheManager.list();
    for (const entry of entries) {
      if (entry.metadata?.originalURL === modelMeta.url) {
        await wllama.cacheManager.delete(entry.name);
      }
    }
  } catch {
    // Ignore cleanup errors
  }

  broadcastEvent('ENGINE_STATUS', await buildStatusPayload());
  return { ok: true };
}

function cleanTranslationOutput(raw) {
  if (!raw) return '';
  return raw
    .replace(/<\|plamo:[^|>]+\|>/g, '')
    .replace(/^\s+|\s+$/g, '');
}

async function handleTranslate({ text, modelId, targetLang, sourceLang, computeMode }) {
  if (!text || !text.trim()) {
    return { ok: true, translatedText: '' };
  }
  if (!modelId) {
    return { ok: false, code: 'NO_MODEL', error: '활성화된 PLaMo 모델이 없습니다.' };
  }

  await ensureModelLoaded(modelId, computeMode || 'auto');

  await acquireSlot();
  try {
    // Double-check model didn't get swapped while waiting for slot
    if (state.loadedModelId !== modelId || !wllama.isModelLoaded()) {
      await ensureModelLoaded(modelId, computeMode || 'auto');
    }

    const safeTarget = (targetLang || 'ko').toLowerCase();
    const safeSource = sourceLang ? sourceLang.toLowerCase() : null;

    // Build both system block and chat_template_kwargs per PLaMo 3 Translate spec
    const sysLines = ['[plamo-translate]', `target_lang=${safeTarget}`];
    const chatTemplateKwargs = { target_lang: safeTarget };
    if (safeSource && safeSource !== safeTarget) {
      sysLines.push(`source_lang=${safeSource}`);
      chatTemplateKwargs.source_lang = safeSource;
    }

    // Sanitize reserved PFML tokens from user text so Jinja validation never throws
    const sanitizedText = text.replace(/<\|plamo:/g, '<|plamo_');

    // Estimate max_tokens generously for CJK/Korean expansion
    const maxTokens = Math.min(768, Math.max(160, Math.ceil(sanitizedText.length * 2.5)));

    const response = await wllama.createChatCompletion({
      messages: [
        { role: 'system', content: sysLines.join('\n') },
        { role: 'user', content: sanitizedText }
      ],
      chat_template_kwargs: chatTemplateKwargs,
      temperature: 0,
      max_tokens: maxTokens,
      stop: ['<|plamo:tag|>', '<|plamo:bos|>']
    });

    const rawContent = response?.choices?.[0]?.message?.content || '';
    const translatedText = cleanTranslationOutput(rawContent);
    if (!translatedText) {
      return { ok: false, error: '번역 결과가 비어 있습니다.' };
    }
    return { ok: true, translatedText };
  } catch (err) {
    console.error('[PLaMo Offscreen] Translation error:', err);
    return { ok: false, error: err?.message || '번역 처리 중 오류가 발생했습니다.' };
  } finally {
    releaseSlot();
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'offscreen') return false;

  (async () => {
    try {
      switch (message.type) {
        case 'GET_ENGINE_STATUS':
          sendResponse({ ok: true, status: await buildStatusPayload() });
          break;
        case 'DOWNLOAD_MODEL':
          sendResponse(await handleDownloadModel(message.modelId, message.computeMode));
          break;
        case 'CANCEL_DOWNLOAD':
          sendResponse(handleCancelDownload(message.modelId));
          break;
        case 'LOAD_MODEL':
          await ensureModelLoaded(message.modelId, message.computeMode);
          sendResponse({ ok: true, status: await buildStatusPayload() });
          break;
        case 'DELETE_MODEL':
          sendResponse(await handleDeleteModel(message.modelId));
          break;
        case 'TRANSLATE':
          sendResponse(await handleTranslate(message));
          break;
        default:
          sendResponse({ ok: false, error: `Unknown offscreen message: ${message.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true;
});

// Signal readiness to background when offscreen document boots
broadcastEvent('OFFSCREEN_READY', {});
