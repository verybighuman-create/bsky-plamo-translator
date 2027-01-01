import { PLAMO_MODELS, TARGET_LANGUAGES, getModelById } from './shared/models.js';

const els = {
  backendPill: document.getElementById('backendPill'),
  toggleEnabled: document.getElementById('toggleEnabled'),
  statusBanner: document.getElementById('statusBanner'),
  errorBanner: document.getElementById('errorBanner'),
  downloadedSummary: document.getElementById('downloadedSummary'),
  modelList: document.getElementById('modelList'),
  targetLangSelect: document.getElementById('targetLangSelect'),
  computeModeSelect: document.getElementById('computeModeSelect'),
  hideNativeToggle: document.getElementById('hideNativeToggle'),
  cacheInfo: document.getElementById('cacheInfo'),
  clearCacheBtn: document.getElementById('clearCacheBtn')
};

let appState = {
  settings: {
    enabled: true,
    activeModelId: '',
    targetLang: 'ko',
    hideOriginalTranslateBtn: true,
    computeMode: 'auto'
  },
  engine: {
    loadedModelId: '',
    loadingModelId: '',
    downloadedModelIds: [],
    downloads: {},
    webgpuSupported: false,
    crossOriginIsolated: false,
    activeBackend: '',
    lastError: ''
  },
  cacheCount: 0
};

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

function populateTargetLanguages() {
  els.targetLangSelect.textContent = '';
  for (const lang of TARGET_LANGUAGES) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = lang.label;
    els.targetLangSelect.appendChild(opt);
  }
}

function showTransientError(msg) {
  if (!msg) {
    els.errorBanner.hidden = true;
    els.errorBanner.textContent = '';
    return;
  }
  els.errorBanner.hidden = false;
  els.errorBanner.textContent = msg;
}

function renderHeaderAndSettings() {
  const { settings, engine, cacheCount } = appState;

  els.toggleEnabled.checked = Boolean(settings.enabled);
  els.targetLangSelect.value = settings.targetLang || 'ko';
  els.computeModeSelect.value = settings.computeMode || 'auto';
  els.hideNativeToggle.checked = Boolean(settings.hideOriginalTranslateBtn);
  els.cacheInfo.textContent = `번역 캐시: ${cacheCount}건`;

  const downloadedCount = engine?.downloadedModelIds?.length || 0;
  els.downloadedSummary.textContent = downloadedCount > 0
    ? `다운로드됨 ${downloadedCount}개 · 즉시 전환 가능`
    : '브라우저 직접 실행 · Ollama 불필요';

  // Engine pill
  if (engine?.loadingModelId) {
    els.backendPill.className = 'pill pill-accent';
    els.backendPill.textContent = '모델 메모리 불러오는 중...';
  } else if (engine?.loadedModelId) {
    els.backendPill.className = 'pill pill-success';
    els.backendPill.textContent = `실행 준비 · ${engine.activeBackend || 'WebGPU/WASM'}`;
  } else if (engine?.webgpuSupported) {
    els.backendPill.className = 'pill pill-accent';
    els.backendPill.textContent = 'WebGPU 지원 · 로컬 직접 실행';
  } else {
    els.backendPill.className = 'pill pill-neutral';
    els.backendPill.textContent = 'WASM (CPU) · 로컬 직접 실행';
  }

  // Status banner
  const activeMeta = getModelById(settings.activeModelId);
  if (!settings.enabled) {
    els.statusBanner.hidden = false;
    els.statusBanner.textContent = '자동 번역이 일시 중지되었습니다. 오른쪽 위 스위치를 켜면 타임라인이 자동 번역됩니다.';
  } else if (!activeMeta) {
    els.statusBanner.hidden = false;
    els.statusBanner.textContent = '아래에서 내 PC 스펙에 맞는 PLaMo 모델을 다운로드하면 자동으로 적용되어 타임라인 번역이 시작됩니다.';
  } else if (engine?.loadingModelId === activeMeta.id) {
    els.statusBanner.hidden = false;
    els.statusBanner.textContent = `${activeMeta.name} (${activeMeta.quant}) 모델을 메모리에 불러오고 있습니다...`;
  } else {
    els.statusBanner.hidden = true;
  }

  if (engine?.lastError) {
    showTransientError(`엔진 오류: ${engine.lastError}`);
  } else {
    showTransientError('');
  }
}

function renderModelList() {
  const { settings, engine } = appState;
  const downloadedSet = new Set(engine?.downloadedModelIds || []);
  const downloads = engine?.downloads || {};

  els.modelList.textContent = '';

  for (const model of PLAMO_MODELS) {
    const isDownloaded = downloadedSet.has(model.id);
    const isActive = settings.activeModelId === model.id && isDownloaded;
    const isLoading = engine?.loadingModelId === model.id;
    const dl = downloads[model.id] || null;

    const card = document.createElement('div');
    card.className = `model-card${isActive ? ' is-active' : ''}`;

    // Top row
    const top = document.createElement('div');
    top.className = 'model-top';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'model-title-group';

    const nameEl = document.createElement('span');
    nameEl.className = 'model-name';
    nameEl.textContent = model.name;

    const quantEl = document.createElement('span');
    quantEl.className = 'model-quant';
    quantEl.textContent = model.quant;

    const badgeEl = document.createElement('span');
    badgeEl.className = `model-badge tone-${model.badgeTone}`;
    badgeEl.textContent = model.badge;

    titleGroup.appendChild(nameEl);
    titleGroup.appendChild(quantEl);
    titleGroup.appendChild(badgeEl);
    top.appendChild(titleGroup);
    card.appendChild(top);

    // Summary
    const summaryEl = document.createElement('p');
    summaryEl.className = 'model-summary';
    summaryEl.textContent = model.summary;
    card.appendChild(summaryEl);

    // Specs box
    const specs = document.createElement('div');
    specs.className = 'model-specs';

    const specRows = [
      ['예상 자원', `${model.ramUsage} · 저장공간 ${model.diskSize}`],
      ['추천 스펙', model.recommendedSpec]
    ];
    for (const [label, value] of specRows) {
      const row = document.createElement('div');
      row.className = 'spec-row';

      const lbl = document.createElement('span');
      lbl.className = 'spec-label';
      lbl.textContent = label;

      const val = document.createElement('span');
      val.className = 'spec-val';
      val.textContent = value;

      row.appendChild(lbl);
      row.appendChild(val);
      specs.appendChild(row);
    }
    card.appendChild(specs);

    // Download progress or Action buttons
    if (dl) {
      const progressWrap = document.createElement('div');
      progressWrap.className = 'progress-wrap';

      const head = document.createElement('div');
      head.className = 'progress-head';

      const statusText = document.createElement('span');
      statusText.textContent = dl.status === 'loading'
        ? '다운로드 완료 · 모델 적용 중...'
        : `다운로드 중... ${formatBytes(dl.loaded)} / ${formatBytes(dl.total)} (${dl.percent}%)`;

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost btn-sm';
      cancelBtn.textContent = '취소';
      cancelBtn.disabled = dl.status === 'loading';
      cancelBtn.addEventListener('click', () => cancelDownload(model.id));

      head.appendChild(statusText);
      head.appendChild(cancelBtn);

      const bar = document.createElement('div');
      bar.className = 'progress-bar';
      const fill = document.createElement('div');
      fill.className = 'progress-fill';
      fill.style.width = `${Math.max(2, dl.percent || 0)}%`;
      bar.appendChild(fill);

      progressWrap.appendChild(head);
      progressWrap.appendChild(bar);
      card.appendChild(progressWrap);
    } else {
      const actions = document.createElement('div');
      actions.className = 'model-actions';

      const right = document.createElement('div');
      right.className = 'model-actions-right';

      if (isActive) {
        const activeTag = document.createElement('span');
        activeTag.className = 'active-tag';
        if (isLoading) {
          const sp = document.createElement('span');
          sp.className = 'mini-spinner';
          activeTag.appendChild(sp);
          activeTag.appendChild(document.createTextNode('불러오는 중...'));
        } else {
          const dot = document.createElement('span');
          dot.className = 'active-dot';
          activeTag.appendChild(dot);
          activeTag.appendChild(document.createTextNode('사용 중'));
        }
        actions.appendChild(activeTag);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger-ghost btn-sm';
        delBtn.textContent = '삭제';
        delBtn.disabled = isLoading;
        delBtn.addEventListener('click', () => deleteModel(model));
        right.appendChild(delBtn);
      } else if (isDownloaded) {
        const downloadedHint = document.createElement('span');
        downloadedHint.className = 'section-sub';
        downloadedHint.textContent = '다운로드 완료';
        actions.appendChild(downloadedHint);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger-ghost btn-sm';
        delBtn.textContent = '삭제';
        delBtn.addEventListener('click', () => deleteModel(model));

        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.className = 'btn btn-secondary';
        useBtn.textContent = isLoading ? '전환 중...' : '이 모델 사용';
        useBtn.disabled = isLoading;
        useBtn.addEventListener('click', () => selectModel(model.id));

        right.appendChild(delBtn);
        right.appendChild(useBtn);
      } else {
        const dlHint = document.createElement('span');
        dlHint.className = 'section-sub';
        dlHint.textContent = '미설치 · 받으면 자동 적용';
        actions.appendChild(dlHint);

        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn btn-primary';
        dlBtn.textContent = `다운로드 (${model.diskSize})`;
        dlBtn.addEventListener('click', () => startDownload(model.id));
        right.appendChild(dlBtn);
      }

      actions.appendChild(right);
      card.appendChild(actions);
    }

    els.modelList.appendChild(card);
  }
}

function renderAll() {
  renderHeaderAndSettings();
  renderModelList();
}

async function fetchState() {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (res?.ok) {
      appState.settings = res.settings || appState.settings;
      appState.engine = res.engine || appState.engine;
      appState.cacheCount = res.cacheCount ?? appState.cacheCount;
      renderAll();
    }
  } catch (err) {
    showTransientError(`상태 불러오기 실패: ${err?.message || err}`);
  }
}

async function startDownload(modelId) {
  showTransientError('');
  const model = getModelById(modelId);
  if (model) {
    appState.engine.downloads = {
      ...(appState.engine.downloads || {}),
      [modelId]: {
        loaded: 0,
        total: model.sizeBytes,
        percent: 0,
        status: 'downloading'
      }
    };
    renderAll();
  }

  const res = await chrome.runtime.sendMessage({ type: 'DOWNLOAD_MODEL', modelId });
  if (!res?.ok) {
    showTransientError(res?.error || '다운로드를 시작할 수 없습니다.');
    await fetchState();
  }
}

async function cancelDownload(modelId) {
  await chrome.runtime.sendMessage({ type: 'CANCEL_DOWNLOAD', modelId });
  await fetchState();
}

async function selectModel(modelId) {
  showTransientError('');
  appState.settings.activeModelId = modelId;
  appState.engine.loadingModelId = modelId;
  renderAll();

  const res = await chrome.runtime.sendMessage({ type: 'SELECT_MODEL', modelId });
  if (!res?.ok) {
    showTransientError(res?.error || '모델 전환에 실패했습니다.');
  }
  await fetchState();
}

async function deleteModel(model) {
  const confirmed = window.confirm(
    `${model.name} (${model.quant}) 모델을 브라우저 캐시에서 삭제할까요?\n(${model.diskSize} 공간이 확보됩니다)`
  );
  if (!confirmed) return;

  showTransientError('');
  const res = await chrome.runtime.sendMessage({ type: 'DELETE_MODEL', modelId: model.id });
  if (!res?.ok) {
    showTransientError(res?.error || '모델 삭제에 실패했습니다.');
  }
  await fetchState();
}

async function updateSetting(patch) {
  const res = await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', patch });
  if (res?.ok && res.settings) {
    appState.settings = res.settings;
    renderAll();
  }
}

// Listen for real-time progress & engine status updates from offscreen
chrome.runtime.onMessage.addListener((message) => {
  if (!message || message.source !== 'offscreen') return;

  if (message.type === 'DOWNLOAD_PROGRESS' && message.payload?.modelId) {
    const { modelId, loaded, total, percent, status } = message.payload;
    appState.engine.downloads = {
      ...(appState.engine.downloads || {}),
      [modelId]: { loaded, total, percent, status }
    };
    renderModelList();
  } else if (message.type === 'ENGINE_STATUS' && message.payload) {
    appState.engine = message.payload;
    fetchState();
  } else if (message.type === 'MODEL_DOWNLOADED' && message.payload?.modelId) {
    appState.settings.activeModelId = message.payload.modelId;
    fetchState();
  }
});

// UI Event listeners
els.toggleEnabled.addEventListener('change', () => {
  updateSetting({ enabled: els.toggleEnabled.checked });
});

els.targetLangSelect.addEventListener('change', () => {
  updateSetting({ targetLang: els.targetLangSelect.value });
});

els.computeModeSelect.addEventListener('change', () => {
  updateSetting({ computeMode: els.computeModeSelect.value });
});

els.hideNativeToggle.addEventListener('change', () => {
  updateSetting({ hideOriginalTranslateBtn: els.hideNativeToggle.checked });
});

els.clearCacheBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
  if (res?.ok) {
    appState.cacheCount = 0;
    renderHeaderAndSettings();
  }
});

populateTargetLanguages();
fetchState();
