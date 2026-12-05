// 자격길잡이 RAG 질문 처리 Lambda
// 흐름: 질문 받기 -> Knowledge Base 검색 -> 유사도 기준 판단 -> 모델로 답변 생성 -> 답변 + 출처 반환
//
// Lambda 환경 변수
//   KB_ID      : Knowledge Base ID (기본값 CLGFTQ5IAT)
//   MODEL_ID   : 답변 생성 모델 추론 프로파일 ID (기본값 apac.amazon.nova-lite-v1:0)
//                Claude 접근이 허용되면 global.anthropic.claude-haiku-5-5 로 바꿔서 사용 가능
//   MIN_SCORE  : 완전히 관련 없는 질문을 거르는 최소 유사도 (기본 0.4)
//   TOP_K      : 검색할 문서 조각 수 (기본 5)

import { BedrockAgentRuntimeClient, RetrieveCommand } from "@aws-sdk/client-bedrock-agent-runtime";
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";

const agentClient = new BedrockAgentRuntimeClient({});
const modelClient = new BedrockRuntimeClient({});

// 환경 변수가 없으면 아래 기본값을 사용 (KB: rag-jj-kb, 모델: Amazon Nova Lite APAC 추론 프로파일)
const KB_ID = process.env.KB_ID || "CLGFTQ5IAT";
const MODEL_ID = process.env.MODEL_ID || "apac.amazon.nova-lite-v1:0";
// 관련 질문(0.45~0.52)과 관련 없는 질문(0.445)의 점수 차이가 작아, 점수는 완전히 엉뚱한 질문만 거르는 바닥값으로 사용
const MIN_SCORE = Number(process.env.MIN_SCORE ?? 0.4);
const TOP_K = Number(process.env.TOP_K ?? 5);

const CONTACT = "큐넷 고객센터(1644-8000) 또는 큐넷 홈페이지(q-net.or.kr)";

const SYSTEM_PROMPT = `당신은 국가기술자격 시험 안내 챗봇 "자격길잡이"입니다.
규칙:
1. 반드시 [문서]에 있는 내용만 사용해서 한국어로 답하세요. 문서에 없는 내용은 추측하지 마세요.
2. [문서]에 답이 없으면 "제공된 문서에서 해당 내용을 찾지 못했습니다."라고만 답하세요.
3. 답변은 핵심부터 짧게 쓰고, 항목이 여러 개면 줄을 나눠 정리하세요.
4. 응시자격처럼 개인 상황에 따라 달라지는 판단은 단정하지 말고, 끝에 "최종 응시자격은 큐넷에서 확인하세요."를 덧붙이세요.
5. 답변에 근거로 쓴 문서 번호를 [1], [2]처럼 표시하세요.`;

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
};

const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

// S3 경로에서 파일 이름만 뽑기 (예: s3://bucket/rules/응시자격.pdf -> 응시자격.pdf)
const fileName = (uri = "") => {
  try { return decodeURIComponent(uri.split("/").pop()); } catch { return uri.split("/").pop(); }
};

export const handler = async (event) => {
  // CORS 사전 요청
  const method = event?.requestContext?.http?.method ?? event?.httpMethod;
  if (method === "OPTIONS") return reply(204, {});

  // 1. 질문 받기
  let question = "";
  try {
    const body = typeof event.body === "string" ? JSON.parse(event.body || "{}") : (event.body ?? event);
    question = String(body.question ?? "").trim();
  } catch {
    return reply(400, { error: "요청 형식이 올바르지 않습니다. JSON으로 {\"question\": \"...\"}를 보내 주세요." });
  }
  if (!question) return reply(400, { error: "질문을 입력해 주세요." });
  if (question.length > 500) return reply(400, { error: "질문은 500자 이내로 입력해 주세요." });

  // 4주차 모니터링용: 단계별 소요 시간과 결과를 한 줄 JSON 로그로 남김 (CloudWatch Logs Insights에서 집계)
  const t0 = Date.now();
  let retrieveMs = 0, generateMs = 0, topScore = 0, usage = {};
  const logResult = (extra) => console.log(JSON.stringify({
    type: "ask_result", question, topScore: Number(topScore.toFixed(3)), retrieveMs, generateMs,
    totalMs: Date.now() - t0, inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0, ...extra,
  }));

  try {
    // 2. Knowledge Base 검색
    const retrieved = await agentClient.send(new RetrieveCommand({
      knowledgeBaseId: KB_ID,
      retrievalQuery: { text: question },
      retrievalConfiguration: { vectorSearchConfiguration: { numberOfResults: TOP_K } },
    }));
    retrieveMs = Date.now() - t0;

    const chunks = (retrieved.retrievalResults ?? []).map((r, i) => ({
      no: i + 1,
      text: r.content?.text ?? "",
      score: r.score ?? 0,
      source: fileName(r.location?.s3Location?.uri),
    }));

    topScore = chunks.length ? Math.max(...chunks.map((c) => c.score)) : 0;
    console.log(JSON.stringify({ question, topScore, scores: chunks.map((c) => [c.source, c.score]) }));

    // 3. 근거 부족 판단: 모델을 부르지 않고 바로 안내
    if (!chunks.length || topScore < MIN_SCORE) {
      logResult({ refused: true, refusedBy: "score", sources: [] });
      return reply(200, {
        answer: `제공된 문서에서 해당 내용을 찾지 못했습니다. ${CONTACT}로 문의해 주세요.`,
        refused: true,
        refusedBy: "score",
        topScore,
        sources: [],
      });
    }

    // 4. 답변 생성
    const docs = chunks.map((c) => `[${c.no}] (${c.source})\n${c.text}`).join("\n\n");
    const tGen = Date.now();
    const result = await modelClient.send(new ConverseCommand({
      modelId: MODEL_ID,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [{ role: "user", content: [{ text: `[문서]\n${docs}\n\n[질문]\n${question}` }] }],
      inferenceConfig: { maxTokens: 800, temperature: 0.2 },
    }));
    generateMs = Date.now() - tGen;
    usage = result.usage ?? {};
    const answer = result.output?.message?.content?.map((p) => p.text ?? "").join("").trim() || "답변을 생성하지 못했습니다.";

    // 4-1. 모델이 문서에서 답을 찾지 못했다고 하면 거절로 처리 (점수 기준을 통과한 관련 없는 질문을 한 번 더 걸러냄)
    if (answer.includes("찾지 못했습니다")) {
      logResult({ refused: true, refusedBy: "model", sources: [] });
      return reply(200, {
        answer: `제공된 문서에서 해당 내용을 찾지 못했습니다. ${CONTACT}로 문의해 주세요.`,
        refused: true,
        refusedBy: "model",
        topScore,
        sources: [],
      });
    }

    // 5. 답변 + 출처 반환
    logResult({ refused: false, sources: [...new Set(chunks.map((c) => c.source))] });
    return reply(200, {
      answer,
      refused: false,
      topScore,
      sources: chunks.map((c) => ({
        no: c.no,
        source: c.source,
        score: Number(c.score.toFixed(3)),
        excerpt: c.text.slice(0, 200),
      })),
    });
  } catch (err) {
    console.error(err);
    logResult({ error: err.name });
    return reply(500, { error: "답변 생성 중 오류가 발생했습니다.", detail: err.name });
  }
};
