import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextResponse } from "next/server";
import { supabase } from "../../../lib/supabase";

const MODEL_NAME = "gemini-3.8-flash";
const PAGE_SIZE = 1000;
const MAX_ROWS = 10000;

type Intent = "expense" | "question" | "chat";

type Extracted = {
  intent: Intent;
  date: string | null;
  amount: number | null;
  description: string | null;
  reply: string | null;
};

type ExpenseRow = {
  date: string;
  amount: number;
  description: string;
};

/* ---------- 날짜 유틸 (한국 시간 기준) ---------- */

function todayInSeoul() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function shiftDate(value: string, days: number) {
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isValidDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function formatKoreanDate(value: string) {
  const [, month, day] = value.split("-");
  return `${Number(month)}월 ${Number(day)}일`;
}

function formatWon(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

function buildCalendarContext(today: string) {
  const d = new Date(`${today}T00:00:00Z`);
  const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
  const mondayOffset = (d.getUTCDay() + 6) % 7;
  const thisMonday = shiftDate(today, -mondayOffset);
  const lastMonday = shiftDate(thisMonday, -7);
  const lastSunday = shiftDate(thisMonday, -1);

  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const monthStart = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const monthEnd = new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);
  const lastMonthStart = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  const lastMonthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

  return [
    `오늘: ${today} (${weekdays[d.getUTCDay()]}요일)`,
    `어제: ${shiftDate(today, -1)}`,
    `이번 주(월~일): ${thisMonday} ~ ${shiftDate(thisMonday, 6)}`,
    `지난주(월~일): ${lastMonday} ~ ${lastSunday}`,
    `이번 달: ${monthStart} ~ ${monthEnd}`,
    `지난달: ${lastMonthStart} ~ ${lastMonthEnd}`,
  ].join("\n");
}

/* ---------- Gemini 응답 파싱 ---------- */

function parseExtracted(text: string): Extracted | null {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    const raw = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const amount = raw.amount === null || raw.amount === undefined ? null : Number(raw.amount);
    const intent: Intent =
      raw.intent === "question" || raw.intent === "chat" ? raw.intent : "expense";

    return {
      intent,
      date: typeof raw.date === "string" && raw.date.trim() ? raw.date.trim() : null,
      amount: amount !== null && Number.isFinite(amount) ? Math.round(amount) : null,
      description:
        typeof raw.description === "string" && raw.description.trim()
          ? raw.description.trim()
          : null,
      reply: typeof raw.reply === "string" && raw.reply.trim() ? raw.reply.trim() : null,
    };
  } catch {
    return null;
  }
}

/* ---------- 오류 처리 ---------- */

function friendlyApiError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);

  if (/\b(401|403)\b|API key|permission/i.test(message)) {
    return "Gemini API 키가 올바르지 않거나 권한이 없어요. GEMINI_API_KEY를 확인해 주세요.";
  }
  if (isDailyQuotaExceeded(error)) {
    return "오늘 쓸 수 있는 AI 무료 사용량을 모두 사용했어요. 내일 다시 시도하거나 API 요금제를 확인해 주세요.";
  }
  if (/\b429\b|quota|rate/i.test(message)) {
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

function isDailyQuotaExceeded(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /PerDay|per day|requests per day/i.test(message);
}

function isRetryable(error: unknown) {
  if (isDailyQuotaExceeded(error)) return false;
  const message = error instanceof Error ? error.message : String(error);
  return /\b(429|500|502|503|504)\b|high demand|overloaded/i.test(message);
}

async function generateWithRetry(
  model: ReturnType<GoogleGenerativeAI["getGenerativeModel"]>,
  prompt: string,
) {
  const delays = [2000, 5000];

  for (let attempt = 0; ; attempt++) {
    try {
      return (await model.generateContent(prompt)).response.text();
    } catch (error) {
      if (attempt >= delays.length || !isRetryable(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

/* ---------- Supabase ---------- */

async function fetchAllExpenses(): Promise<ExpenseRow[]> {
  const rows: ExpenseRow[] = [];

  for (let from = 0; from < MAX_ROWS; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("expenses")
      .select("date, amount, description")
      .order("date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(`SUPABASE: ${error.message}`);

    const page = (data ?? []) as ExpenseRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  return rows;
}

/* ---------- 통계 질문 응답 ---------- */

const QUESTION_WORD = /(얼마|뭐|무엇|무슨|어떻게|어디|언제|몇|누구|어떤|왜|\?|？)/;

async function answerQuestion(
  genAI: GoogleGenerativeAI,
  question: string,
  today: string,
) {
  let expenses: ExpenseRow[];
  try {
    expenses = await fetchAllExpenses();
  } catch (error) {
    console.error("[api/chat] Supabase fetch error:", error);
    return NextResponse.json({
      reply: "저장된 지출 내역을 불러오지 못했어요. 잠시 후 다시 물어봐 주세요.",
      saved: false,
    });
  }

  if (expenses.length === 0) {
    return NextResponse.json({
      reply: "아직 저장된 지출이 없어요. 먼저 지출을 알려주시면 통계도 말씀드릴게요!",
      saved: false,
    });
  }

  const model = genAI.getGenerativeModel({
    model: MODEL_NAME,
    systemInstruction:
      "당신은 친근하고 다정한 한국어 AI 가계부 비서입니다. 제공된 지출 데이터만 근거로 사용자의 질문에 답합니다. 항상 한국어 존댓말(~예요, ~했어요)로 자연스럽게 말하고, 마크다운이나 표는 쓰지 않습니다.",
    generationConfig: { temperature: 0.3 },
  });

  const dataLines = expenses
    .map((item) => `${item.date} | ${item.amount} | ${item.description}`)
    .join("\n");

  const prompt = `[기준 날짜 정보 - 한국 시간]
${buildCalendarContext(today)}

[지출 데이터] (총 ${expenses.length}건, 형식: 날짜 | 금액(원) | 내용, 최신순)
${dataLines}

[답변 규칙]
- 위 데이터에 있는 내용만 근거로 답하세요. 없는 내용을 지어내지 마세요.
- "이번 달", "지난주", "어제" 등은 위 기준 날짜 정보의 범위를 사용하세요. 범위 경계(시작일·종료일)도 포함해서 계산합니다.
- 합계는 해당하는 항목을 빠짐없이 더해 정확히 계산하세요.
- "식비", "교통비"처럼 분류를 묻는 질문은 내용을 보고 해당 분류에 속하는 항목(예: 점심·커피·배달 → 식비, 택시·버스·지하철 → 교통비)을 묶어서 계산하세요.
- 금액은 천 단위 쉼표와 "원"을 붙이세요. (예: 20,000원)
- 해당 기간이나 분류의 기록이 없으면 "기록이 없어요"라고 솔직하게 알려주세요.
- 말투는 자연스럽고 친근하게, 핵심 답을 먼저 말하고 필요하면 한 줄 정도 덧붙이세요. 전체 4문장 이내.
- 여러 항목을 나열해야 하면 줄바꿈으로 한 줄에 하나씩 보여주세요.

[사용자 질문]
${question}`;

  try {
    const text = (await generateWithRetry(model, prompt)).trim();
    return NextResponse.json({
      reply: text || "답변을 만들지 못했어요. 한 번만 더 물어봐 주시겠어요?",
      saved: false,
    });
  } catch (error) {
    console.error("[api/chat] Gemini answer error:", error);
    return NextResponse.json({ error: friendlyApiError(error) }, { status: 502 });
  }
}

/* ---------- 라우트 ---------- */

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "서버에 GEMINI_API_KEY가 설정되어 있지 않아요." },
      { status: 500 },
    );
  }

  let message: string | undefined;
  try {
    const body = (await request.json()) as { message?: string };
    message = body.message?.trim();
  } catch {
    return NextResponse.json({ error: "잘못된 요청이에요." }, { status: 400 });
  }

  if (!message) {
    return NextResponse.json({ error: "메시지를 입력해 주세요." }, { status: 400 });
  }

  const today = todayInSeoul();
  const genAI = new GoogleGenerativeAI(apiKey);

  const classifier = genAI.getGenerativeModel({
    model: MODEL_NAME,
    systemInstruction:
      "당신은 한국어 전용 AI 가계부 비서입니다. 사용자의 자연어 메시지를 분류하고 지출 정보를 추출해 JSON으로만 답합니다. 모든 문자열은 반드시 한국어로 작성합니다.",
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
    },
  });

  const prompt = `오늘 날짜: ${today} (한국 시간 기준)

아래 사용자 메시지를 분류하고, 지출 입력이면 정보를 추출하세요.

[intent 분류 규칙]
- "expense" (지출 입력): 메시지에 구체적인 금액이 포함되어 있고 쓴 돈을 기록하려는 말일 때. 금액 없이 "점심 먹었어"처럼 지출을 알리는 말도 expense입니다.
- "question" (통계 질문): "얼마", "뭐", "무엇", "어떻게", "언제", "어디", "몇" 같은 의문사가 있거나 "?"로 끝나며, 저장된 지출 내역에 대해 묻는 말일 때.
  예) "이번 달 총 지출이 얼마야?", "가장 많이 쓴 항목이 뭐야?", "어제 뭐 샀더라?", "지난주에 얼마 썼어?", "식비로 얼마나 쓰고 있어?"
- "chat" (그 외): 인사, 잡담 등 지출 입력도 통계 질문도 아닌 말.
- 금액이 들어 있으면 의문형이어도 지출 입력(expense)으로 봅니다. (예: "어제 택시 2만 원 나왔어" → expense)

[필드 규칙]
- date: YYYY-MM-DD. "오늘", "어제", "그저께", "지난주 금요일" 같은 표현은 오늘 날짜 기준으로 계산합니다. 날짜 표현이 전혀 없으면 ${today}. "예전에", "저번에"처럼 특정할 수 없으면 null. (expense일 때만)
- amount: 원 단위 양의 정수. "2만 원"→20000, "1만5천원"→15000, "삼천원"→3000. 알 수 없으면 null.
- description: 지출 내용을 짧은 한글 명사로 (예: "택시", "점심", "커피"). 알 수 없으면 null.
- reply: intent가 "chat"일 때만 가계부 비서로서 친근한 한국어 한두 문장으로 답합니다. 그 외에는 null.

JSON 형식으로만 응답:
{"intent":"expense","date":"YYYY-MM-DD","amount":20000,"description":"택시","reply":null}

사용자 메시지: ${message}`;

  let responseText: string;
  try {
    responseText = await generateWithRetry(classifier, prompt);
  } catch (error) {
    console.error("[api/chat] Gemini error:", error);
    return NextResponse.json({ error: friendlyApiError(error) }, { status: 502 });
  }

  const extracted = parseExtracted(responseText);
  if (!extracted) {
    return NextResponse.json(
      { error: "AI 응답을 이해하지 못했어요. 다시 한 번 말씀해 주세요." },
      { status: 502 },
    );
  }

  // 금액이 없는데 의문사/물음표가 있으면 통계 질문으로 처리
  const isQuestion =
    extracted.intent === "question" ||
    (extracted.intent === "expense" &&
      extracted.amount === null &&
      QUESTION_WORD.test(message));

  if (isQuestion) {
    return answerQuestion(genAI, message, today);
  }

  if (extracted.intent === "chat") {
    return NextResponse.json({
      reply:
        extracted.reply ??
        '지출을 기록하거나 "이번 달 얼마 썼어?"처럼 물어보세요!',
      saved: false,
    });
  }

  const date = extracted.date && isValidDate(extracted.date) ? extracted.date : null;
  const { amount, description } = extracted;
  const validAmount = amount !== null && amount > 0 ? amount : null;

  if (!date || !validAmount) {
    const missing = !date && !validAmount ? "날짜와 금액을" : !date ? "날짜를" : "금액을";
    return NextResponse.json({
      reply: `${missing} 정확히 알 수 없어요. 다시 알려주시겠어요? (예: "어제 택시 2만 원")`,
      saved: false,
    });
  }

  const finalDescription = description ?? "지출";

  const { error: insertError } = await supabase.from("expenses").insert({
    date,
    amount: validAmount,
    description: finalDescription,
  });

  if (insertError) {
    console.error("[api/chat] Supabase error:", insertError);
    return NextResponse.json({
      reply: "지출은 이해했지만 저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
      saved: false,
    });
  }

  return NextResponse.json({
    reply: `${formatKoreanDate(date)} ${finalDescription} ${formatWon(validAmount)}원을 저장했어요!`,
    saved: true,
    expense: { date, amount: validAmount, description: finalDescription },
  });
}
