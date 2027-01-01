/**
 * Curated PLaMo 3 Translate GGUF models optimized for typical desktop/laptop PCs.
 * Downloaded directly from Preferred Networks' official Hugging Face repositories
 * into the browser's OPFS cache and executed locally via WebGPU / WASM (no Ollama required).
 */
export const PLAMO_MODELS = [
  {
    id: 'plamo-3-translate-0.8b-q4_k_m',
    name: 'PLaMo 3 Translate 0.8B',
    quant: 'Q4_K_M',
    url: 'https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF/resolve/main/plamo-3-translate-0.8b-Q4_K_M.gguf',
    sizeBytes: 573126848,
    badge: '초경량 · 초고속',
    badgeTone: 'fast',
    diskSize: '약 0.57 GB',
    ramUsage: 'RAM / VRAM 약 1.1~1.6 GB',
    recommendedSpec: 'RAM 8GB 이상 일반 노트북 · 내장그래픽 / CPU 전용 PC',
    summary: '가장 빠르고 가벼워 타임라인 실시간 자동 번역에 부담이 거의 없습니다.'
  },
  {
    id: 'plamo-3-translate-2b-q4_k_m',
    name: 'PLaMo 3 Translate 2B',
    quant: 'Q4_K_M',
    url: 'https://huggingface.co/pfnet/plamo-3-translate-2b-GGUF/resolve/main/plamo-3-translate-2b-Q4_K_M.gguf',
    sizeBytes: 1807203040,
    badge: '추천 · 균형',
    badgeTone: 'recommended',
    diskSize: '약 1.81 GB',
    ramUsage: 'RAM / VRAM 약 2.6~3.5 GB',
    recommendedSpec: 'RAM 16GB 이상 또는 GPU VRAM 4GB 이상',
    summary: '속도와 자연스러운 번역 품질의 균형이 가장 좋은 표준 모델입니다.'
  },
  {
    id: 'plamo-3-translate-8b-q3_k_m',
    name: 'PLaMo 3 Translate 8B',
    quant: 'Q3_K_M',
    url: 'https://huggingface.co/pfnet/plamo-3-translate-8b-GGUF/resolve/main/plamo-3-translate-8b-Q3_K_M.gguf',
    sizeBytes: 4310218016,
    badge: '고품질 · 절약형',
    badgeTone: 'quality',
    diskSize: '약 4.31 GB',
    ramUsage: 'VRAM 약 5.2~6.2 GB (또는 RAM 16GB+)',
    recommendedSpec: 'GPU VRAM 6~8GB (RTX 3050 / 3060 / 4060 등)',
    summary: '메모리 점유를 줄이면서도 8B급의 뛰어난 문맥 이해력을 제공합니다.'
  },
  {
    id: 'plamo-3-translate-8b-q4_k_m',
    name: 'PLaMo 3 Translate 8B',
    quant: 'Q4_K_M',
    url: 'https://huggingface.co/pfnet/plamo-3-translate-8b-GGUF/resolve/main/plamo-3-translate-8b-Q4_K_M.gguf',
    sizeBytes: 5280445728,
    badge: '최고 품질',
    badgeTone: 'pro',
    diskSize: '약 5.28 GB',
    ramUsage: 'VRAM 약 6.5~7.8 GB (또는 RAM 16~32GB)',
    recommendedSpec: 'GPU VRAM 8GB 이상 (RTX 3060 12GB / 4060 Ti / 4070+)',
    summary: '일반 PC에서 구동 가능한 최상급 번역 품질로 구어체·뉘앙스에 강합니다.'
  }
];

export const TARGET_LANGUAGES = [
  { code: 'ko', label: '한국어' },
  { code: 'en', label: '영어' },
  { code: 'ja', label: '일본어' },
  { code: 'zh-hans', label: '중국어(간체)' },
  { code: 'zh-hant', label: '중국어(번체)' },
  { code: 'es', label: '스페인어' },
  { code: 'fr', label: '프랑스어' },
  { code: 'de', label: '독일어' }
];

export const DEFAULT_SETTINGS = {
  enabled: true,
  activeModelId: '',
  targetLang: 'ko',
  hideOriginalTranslateBtn: true,
  computeMode: 'auto' // 'auto' (WebGPU + CPU fallback) | 'cpu' (WASM CPU only)
};

export function getModelById(id) {
  return PLAMO_MODELS.find((m) => m.id === id) || null;
}

export function getModelByUrl(url) {
  return PLAMO_MODELS.find((m) => m.url === url) || null;
}
