import type { GenerativeModel } from "@google/generative-ai";

export const MODEL_NAME = "gemini-3.8-flash";

/* ---------- 날짜/금액 유틸 (한국 시간 기준) ---------- */

export function todayInSeoul() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function formatKoreanDate(value: string) {
  const [, month, day] = value.split("-");
  return `${Number(month)}월 ${Number(day)}일`;
}

export function formatWon(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

/* ---------- Gemini 오류 처리 ---------- */

export function isDailyQuotaExceeded(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /PerDay|per day|requests per day/i.test(message);
}

export function isRetryable(error: unknown) {
  if (isDailyQuotaExceeded(error)) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /\b(429|500|502|503|504)\b|high demand|overloaded|fetch failed|ECONNRESET|terminated/i.test(
    message,
  );
}

export function friendlyApiError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);

  if (/\b(401|403)\b|API key|permission/i.test(message)) {
    return "Gemini API 키가 올바르지 않거나 권한이 없어요. GEMINI_API_KEY를 확인해 주세요.";
  }
  if (isDailyQuotaExceeded(error)) {
    return "오늘 쓸 수 있는 AI 무료 사용량을 모두 사용했어요. 내일 다시 시도하거나 API 요금제를 확인해 주세요.";
  }
  if (/\b429\b|quota|rate limit|too many requests|RESOURCE_EXHAUSTED/i.test(message)) {
    return "요청이 너무 많아요. 잠시 후 다시 시도해 주세요.";
  }
  if (/\b(500|502|503|504)\b|high demand|overloaded|unavailable/i.test(message)) {
    return "AI 서버가 지금 혼잡해요. 잠시 후 다시 시도해 주세요.";
  }
  if (/\b404\b|no longer available|not found/i.test(message)) {
    return "AI 모델을 찾을 수 없어요. 모델 설정을 확인해 주세요.";
  }
  if (/fetch failed|network|ENOTFOUND|ECONNRESET|timeout/i.test(message)) {
    return "AI 서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.";
  }
  return "AI 응답을 가져오는 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요.";
}

export async function generateWithRetry(
  model: GenerativeModel,
  request: Parameters<GenerativeModel["generateContent"]>[0],
) {
  const delays = [2000, 5000];

  for (let attempt = 0; ; attempt++) {
    try {
      return (await model.generateContent(request)).response.text();
    } catch (error) {
      if (attempt >= delays.length || !isRetryable(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}
