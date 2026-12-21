# 출시 체크리스트

**바뀐 점:** `community-plugins.json`에 PR을 보내는 방식은 이전 절차입니다. 지금은 https://community.obsidian.md 에서 제출하고 자동 심사를 받습니다(2026-12-21 공식 문서 확인).

## 1. 로컬 검증 (피클)

- [ ] Node 22에서 `npm install && npm run build && npm test` 통과
- [ ] `npm run lint` 오류 0개. 경고 1개(설정 검색용 새 API)는 정상입니다.
- [ ] 시험용 볼트의 `.obsidian/plugins/prompt-ledger/`에 `main.js`, `manifest.json`, `styles.css` 복사
- [ ] 실제 ChatGPT·Claude·Gemini 내보내기 파일로 각각 가져오기. 이 코드는 샘플 파일로만 시험했습니다.
- [ ] 설정 화면, 가져오기 창, 업그레이드 안내 창이 라이트·다크 테마에서 읽히는지 확인
- [ ] 가능하면 모바일에서도 가져오기 1회

## 2. GitHub 공개 저장소 (성구님)

- [ ] 공개 저장소 생성. 예: `Kim-Sunggu/prompt-ledger`
- [ ] zip 내용물을 저장소 **최상위**에 올리기. `manifest.json`이 기본 브랜치 최상위에 있어야 합니다.
- [ ] Issues 켜기. 지원 창구로 씁니다.
- [ ] 이름과 id 중복 확인: https://community.obsidian.md/plugins 에서 `PromptLedger`, `prompt-ledger` 검색

## 3. Polar (성구님)

- [ ] `docs/POLAR_SETUP.md`대로 제품 생성, 심사 통과, 지급 계좌 연결
- [ ] `src/license.ts`의 `POLAR_CONFIG`에 값 입력
- [ ] 샌드박스 시험 표 통과 후 운영 값으로 복구

## 4. 릴리스

- [ ] `npm run build && npm test && npm run check:release` 통과
- [ ] 커밋 후 태그 `1.0.0`. `v`를 붙이지 않습니다. `manifest.json`의 `version`과 같아야 합니다.
- [ ] GitHub Release를 만들고 `main.js`, `manifest.json`, `styles.css`를 **개별 파일로** 첨부

`main.js`는 `.gitignore`에 있어 저장소에는 올라가지 않고 릴리스에만 첨부됩니다.

## 5. 커뮤니티 제출 (성구님)

- [ ] https://community.obsidian.md 에 Obsidian 계정으로 로그인하고 GitHub 계정 연결
- [ ] 플러그인 추가에서 저장소 선택
- [ ] 결제 표시는 **Optional payment** 선택
- [ ] 자동 심사 결과 확인. 오류가 있으면 고치고 버전을 올려 새 릴리스를 만듭니다. 오류가 남아 있는 동안에는 설치할 수 없습니다.

## 6. 다음 버전

- [ ] `manifest.json`, `package.json`, `versions.json`의 버전을 함께 올리기. 테스트가 일치 여부를 검사합니다.
- [ ] `src/pricing.ts` 단가 갱신
