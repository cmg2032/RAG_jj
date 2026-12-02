# RAG_jj - 자격증 시험 안내 RAG 챗봇 "자격길잡이"

큐넷 공개 자료(시행공고, 출제기준, 응시자격)를 근거로 자격증 시험 질문에 답하는 RAG 챗봇입니다.
답변마다 근거 문서(출처)를 함께 보여주고, 문서에 없는 내용은 답하지 않습니다.

## 구성 (AWS 서울 리전)

| 구성 요소 | 사용 서비스 |
|---|---|
| 웹 화면 | S3 정적 웹 사이트 호스팅 (`frontend/index.html`) |
| 질문 API | API Gateway HTTP API `POST /ask` → Lambda `rag-jj-ask` |
| 문서 저장소 | S3 (`rules/` 폴더) |
| 벡터 검색 | Bedrock Knowledge Base + S3 Vectors, 임베딩 Titan Text Embeddings V2 |
| 답변 생성 | Amazon Nova Lite (`apac.amazon.nova-lite-v1:0`) |

## 동작 흐름

1. 사용자가 웹 화면에서 질문을 입력합니다.
2. Lambda가 Knowledge Base에서 관련 문서 조각을 5개 검색합니다.
3. 유사도 점수가 기준(0.4)보다 낮으면 답변하지 않고 문의처를 안내합니다.
4. 검색된 문서만 근거로 Nova Lite가 답변을 만들고, 출처 번호를 붙입니다.
5. 모델이 문서에서 답을 찾지 못했다고 하면 그 경우도 답변 불가로 처리합니다.

## 폴더

```
backend/health/index.mjs   2주차 테스트 API (상태 확인)
backend/ask/index.mjs      3주차 RAG 질문 API
frontend/index.html        채팅 웹 화면
docs/                      표가 많은 PDF를 줄글로 정리한 문서 (Knowledge Base에 함께 업로드)
```

## Lambda 환경 변수 (선택)

| 이름 | 기본값 |
|---|---|
| `KB_ID` | `CLGFTQ5IAT` |
| `MODEL_ID` | `apac.amazon.nova-lite-v1:0` |
| `MIN_SCORE` | `0.4` |
| `TOP_K` | `5` |
