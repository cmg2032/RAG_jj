export const handler = async (event) => {
  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    },
    body: JSON.stringify({
      service: "자격길잡이 RAG 챗봇",
      status: "ok",
      message: "API 정상 동작",
      time: new Date().toISOString()
    })
  };
};
