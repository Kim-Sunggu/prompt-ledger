# 모델 단가 출처 (2026-12-21 확인)

단가표 위치: `src/pricing.ts`의 `DEFAULT_PRICES`. 단위는 100만 토큰당 USD이고, 표준(짧은 컨텍스트) 정가입니다.

| 구분 | 출처 | 신뢰도 |
| --- | --- | --- |
| Claude | https://platform.claude.com/docs/en/about-claude/pricing | 공식 페이지에서 확인 |
| GPT | https://benchlm.ai/openai/api-pricing, https://brandmediaworks.com/insights/openai-api-pricing, https://llm-track.com/model-prices/openai | 제3자 집계끼리 일치. **공식 페이지 재확인 필요** |
| Gemini | https://benchlm.ai/google/api-pricing, https://justinmckelvey.com/blog/gemini-api-pricing | 제3자 집계끼리 일치. **공식 페이지 재확인 필요** |
| `legacy` 주석이 붙은 행 | 해당 모델이 현행이던 시기의 공개 단가 | 이번에 다시 확인하지 않음 |

- Gemini 3.6~3.8 Flash는 2027-01-01부터 단가가 두 배가 됩니다. 시작 날짜가 있는 별도 행으로 반영했습니다.
- Gemini 4 계열은 정확한 API 모델 ID를 확인하지 못해 넣지 않았습니다(코드에 TODO).
- 표에 없는 모델은 비슷한 모델로 추측하지 않고 "가격 없음"으로 표시합니다.
