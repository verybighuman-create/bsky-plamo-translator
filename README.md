# Bluesky PLaMo 자동 번역기 (Chrome 확장 프로그램)

올라마(Ollama)나 별도 서버 설치 없이, 크롬 브라우저 내장 추론 엔진(WebGPU / WebAssembly)으로 **PLaMo 3 Translate** 모델을 직접 실행해 블루스카이(`bsky.app`) 타임라인을 자동 번역하는 확장 프로그램입니다.

## 주요 기능

- **X 스타일 인라인 번역 표시**: 기존 블루스카이의 하단 `번역` 버튼을 숨기고, 게시글 상단에 `원문 언어 일본어  원본 보기` 형태로 표시됩니다.
- **게시글별 개별 토글**: 타임라인에 뜨는 외국어 게시글을 자동 번역하며, `원본 보기` / `번역 보기`를 클릭하면 **클릭한 게시글만** 원본과 번역본 사이를 전환합니다.
- **Ollama 없는 직접 실행**: `@wllama/wllama` v4 (llama.cpp WebGPU + 멀티스레드 WASM, PLaMo 3 아키텍처 지원)를 확장 프로그램에 내장해 Hugging Face 공식 GGUF 모델을 브라우저 로컬 캐시(OPFS)로 직접 다운로드 및 실행합니다.
- **일반 PC용 PLaMo 모델 큐레이션 & 즉시 전환**:
  - **PLaMo 3 Translate 0.8B (`Q4_K_M`)** — 약 0.57 GB / RAM·VRAM 1.1~1.6 GB / RAM 8GB+ 일반 노트북·CPU 전용
  - **PLaMo 3 Translate 2B (`Q4_K_M`)** ★ 추천 — 약 1.81 GB / RAM·VRAM 2.6~3.5 GB / RAM 16GB+ 또는 GPU VRAM 4GB+
  - **PLaMo 3 Translate 8B (`Q3_K_M`)** — 약 4.31 GB / VRAM 5.2~6.2 GB / GPU VRAM 6~8GB
  - **PLaMo 3 Translate 8B (`Q4_K_M`)** — 약 5.28 GB / VRAM 6.5~7.8 GB / GPU VRAM 8GB+
- **다운로드 시 자동 적용 & 자유 전환**: 원하는 모델의 `다운로드`를 누르면 완료 즉시 자동 적용되며, 여러 모델을 받아두면 `이 모델 사용` 버튼으로 자유롭게 전환할 수 있습니다.

## 크롬에 설치하는 방법

1. 크롬 주소창에 `chrome://extensions/` 입력 후 이동합니다.
2. 오른쪽 상단의 **개발자 모드**를 켭니다.
3. 왼쪽 상단의 **압축해제된 확장 프로그램을 로드합니다**를 클릭하고 이 프로젝트 폴더(`bsky-plamo-translator`)를 선택합니다.
4. 크롬 툴바의 확장 프로그램 아이콘을 클릭해 원하는 PLaMo 모델을 다운로드합니다.
5. `https://bsky.app/`에 접속하거나 새로고침하면 타임라인 게시글이 자동으로 번역됩니다.

## 참고

- 처음 모델을 다운로드한 뒤에는 브라우저 로컬 저장소(OPFS)에 캐시되어 오프라인에서도 빠르게 재로딩됩니다.
- GPU 드라이버에 따라 WebGPU 초기화 오류가 발생할 경우, 팝업 하단 **실행 장치** 설정을 `CPU 전용 (WASM)`으로 변경할 수 있습니다.

## 라이선스

**Built with PLaMo**

- **번역 모델**: PLaMo 3 Translate는 Preferred Networks의 [PLaMo Community License](https://plamo.preferredai.jp/info/plamo-community-license-en)를 따릅니다. 모델을 내려받아 쓰면 이 계약이 적용됩니다.
  - 개인·학술 등 비상업 용도는 무료입니다. 상업적으로 쓰려면 사전 등록 등 계약서 3조의 조건을 충족해야 합니다.
  - 계약서 사본: [영어](licenses/PLaMo-Community-License-en.txt), [일본어](licenses/PLaMo-Community-License-ja.txt)
- **외부 오픈소스**: wllama, llama.cpp 등 포함된 오픈소스의 저작권 고지와 라이선스 전문은 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)에 있습니다.
