# Polar 설정 (성구님·피클용)

API 내용은 2026-12-21에 Polar 공식 문서로 확인했습니다. 대시보드의 메뉴 이름은 바뀔 수 있습니다.

## 1. 먼저 필요한 것

Polar 심사에는 `https://`로 열리는 제품 웹사이트와 지원용 이메일이 필요합니다. **GitHub 공개 저장소를 먼저 만들고** 그 주소를 웹사이트로 쓰는 방법이 가장 간단합니다. 저장소 주소가 심사에서 받아들여지는지는 확인하지 못했습니다. 거절되면 GitHub Pages로 소개 페이지를 만듭니다.

## 2. 제품 만들기

1. License Keys 혜택(Benefit)을 만듭니다.
   - **Limit Activations: 켜기, 3 권장.** 이 설정을 끄면 activate 호출이 403을 돌려줍니다. 코드는 이 경우도 처리하지만, 기기 수를 제한할 수 없습니다.
   - **Enable user to deactivate instances via Polar: 켜기.** 고객이 기기를 직접 해제할 수 있어 문의가 줄어듭니다.
   - 만료(Expires): **끄기.** 일시불 상품입니다.
   - 사용량 제한(Limit Usage): 끄기.
   - 접두사(Prefix): 선택. 예: `PLEDGER`
2. 제품을 만듭니다. 이름 `PromptLedger Pro`, 일회성(One-time), $19, 위의 혜택 연결.
3. 이 제품의 Checkout Link를 만듭니다.

## 3. 코드에 넣을 값

파일은 `src/license.ts`, 상수는 `POLAR_CONFIG`입니다. 모두 공개해도 되는 식별자입니다.

| 상수 | 값 | 찾는 곳 |
| --- | --- | --- |
| `organizationId` | 조직 UUID | Settings > Identifiers |
| `benefitId` | License Keys 혜택의 UUID | 혜택 상세 화면 |
| `checkoutUrl` | Checkout Link 주소 | Checkout Links |
| `apiBase` | `https://api.polar.sh` | 그대로 둠 |

**Polar 액세스 토큰(`polar_oat_...`)은 절대 넣지 않습니다.** 이 플러그인이 쓰는 API에는 토큰이 필요 없습니다.

값을 넣은 뒤 확인합니다.

```bash
npm run build && npm test && npm run check:release
```

`organizationId`가 비어 있으면 무료 기능만 동작하고, 설정 화면에 Pro 구매가 아직 열리지 않았다고 표시됩니다.

## 4. 실제 키로 시험하기

결제 없이 시험하려면 Polar 샌드박스(https://sandbox.polar.sh)를 씁니다. 샌드박스는 별도 환경이라 조직과 제품을 다시 만들어야 합니다.

1. `apiBase`를 `https://sandbox-api.polar.sh`로 바꾸고 샌드박스의 ID를 넣어 빌드합니다.
2. 샌드박스에서 테스트 결제를 해 키를 받습니다.
3. 터미널에서 먼저 확인합니다.

```bash
curl -i -X POST https://sandbox-api.polar.sh/v1/customer-portal/license-keys/activate \
  -H "Content-Type: application/json" \
  -d '{"key":"<KEY>","organization_id":"<ORG_ID>","label":"Test device"}'

curl -i -X POST https://sandbox-api.polar.sh/v1/customer-portal/license-keys/validate \
  -H "Content-Type: application/json" \
  -d '{"key":"<KEY>","organization_id":"<ORG_ID>","activation_id":"<위 응답의 id>","benefit_id":"<BENEFIT_ID>"}'
```

4. Obsidian에서 아래를 확인합니다.

| 시험 | 기대 결과 |
| --- | --- |
| 키 입력 후 Activate | "Pro is active" 표시, Pro 명령 사용 가능 |
| Obsidian 재시작 | Pro 유지 |
| 인터넷을 끄고 Check now | "Polar could not be reached", Pro 유지 |
| 대시보드에서 키를 비활성화한 뒤 Check now | 즉시 잠금 |
| 키를 다시 활성화한 뒤 Check now | 잠금 해제 |
| Deactivate | 키가 지워지고 Polar의 활성화 목록에서도 사라짐 |

5. **출시 전에 운영 환경 값으로 되돌립니다.** `npm run check:release`가 샌드박스 주소를 찾아 막아 줍니다.

## 5. 문서로 확인한 API

공통: `POST`, JSON, 토큰 없음. 주소는 `https://api.polar.sh/v1/customer-portal/license-keys/` 뒤에 이름을 붙입니다.

| 호출 | 필수 | 선택 | 성공 | 실패 |
| --- | --- | --- | --- | --- |
| `activate` | `key`, `organization_id`, `label` | `conditions`, `meta` | 200. `id`가 활성화 ID이고 `license_key` 객체가 함께 옴 | 403 `NotPermitted`: 취소·비활성·만료, 한도 도달, 활성화 제한이 꺼진 혜택. 404: 없는 키 |
| `validate` | `key`, `organization_id` | `activation_id`, `benefit_id`, `customer_id`, `increment_usage`, `conditions` | 200. `status`는 항상 `granted` | 404 `ResourceNotFound`: 없는 키, 취소·비활성·만료, 활성화나 혜택 불일치 |
| `deactivate` | `key`, `organization_id`, `activation_id` | 없음 | 204, 본문 없음 | 404 |

오류 본문은 `{ "error": "...", "detail": "..." }`이고, 형식 오류는 422입니다.

**요청서와 다른 점:** 취소된 키는 `status: "revoked"`로 오지 않고 **404로 옵니다.** 그래서 코드는 Polar 형식의 404를 받으면 즉시 잠급니다. 공용 와이파이 로그인 페이지처럼 Polar 형식이 아닌 404는 오프라인으로 처리해, 정상 구매자가 잠기지 않게 했습니다.

문서:

- https://polar.sh/docs/features/benefits/validate-license-keys.md
- https://polar.sh/docs/features/benefits/license-keys.md
- https://polar.sh/docs/api-reference/customer-portal/license-keys/activate
- https://polar.sh/docs/api-reference/customer-portal/license-keys/validate
- https://polar.sh/docs/api-reference/customer-portal/license-keys/deactivate
- https://polar.sh/docs/merchant-of-record/review-checklist.md

## 6. 가정한 것 (실제 키로 확인 필요)

- `detail` 문구에 `revoked`나 `disabled`가 들어 있으면 그 상태로 기록합니다. 문구 형식은 문서에 없습니다. 문구가 달라도 잠금 자체는 똑같이 동작합니다.
- 환불하면 키가 자동으로 취소되는지는 확인하지 못했습니다. 샌드박스에서 환불해 보세요.
- 호출 횟수 제한은 문서에 없습니다. 플러그인은 기기당 하루 약 1회 호출합니다.
