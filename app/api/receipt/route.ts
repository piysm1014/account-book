import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextResponse } from "next/server";
import {
  MODEL_NAME,
  formatKoreanDate,
  formatWon,
  friendlyApiError,
  generateWithRetry,
  isValidDate,
  todayInSeoul,
} from "../../../lib/gemini";
import { CATEGORY_GUIDE, isCategory, resolveCategory, type Category } from "../../../lib/categories";
import { insertExpense } from "../../../lib/expenses";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

type ReceiptData = {
  isReceipt: boolean;
  store: string | null;
  date: string | null;
  amount: number | null;
  category: Category | null;
};

function parseReceipt(text: string): ReceiptData | null {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;

  try {
    const raw = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const amount = raw.amount === null || raw.amount === undefined ? null : Number(raw.amount);

    return {
      isReceipt: raw.isReceipt !== false,
      store: typeof raw.store === "string" && raw.store.trim() ? raw.store.trim() : null,
      date: typeof raw.date === "string" && raw.date.trim() ? raw.date.trim() : null,
      amount: amount !== null && Number.isFinite(amount) ? Math.round(amount) : null,
      category: isCategory(raw.category) ? raw.category : null,
    };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "서버에 GEMINI_API_KEY가 설정되어 있지 않아요." },
      { status: 500 },
    );
  }

  let file: File | null = null;
  try {
    const form = await request.formData();
    const entry = form.get("image");
    file = entry instanceof File ? entry : null;
  } catch {
    return NextResponse.json({ error: "잘못된 요청이에요." }, { status: 400 });
  }

  if (!file || file.size === 0) {
    return NextResponse.json({ error: "영수증 사진을 선택해 주세요." }, { status: 400 });
  }
  if (!file.type.startsWith("image/")) {
    return NextResponse.json({ error: "이미지 파일만 올릴 수 있어요." }, { status: 400 });
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      { error: "사진 용량이 너무 커요. 8MB 이하의 사진을 올려 주세요." },
      { status: 413 },
    );
  }

  const today = todayInSeoul();
  const imageBase64 = Buffer.from(await file.arrayBuffer()).toString("base64");

  const model = new GoogleGenerativeAI(apiKey).getGenerativeModel({
    model: MODEL_NAME,
    systemInstruction:
      "당신은 영수증 사진을 읽어 정보를 추출하는 한국어 AI 가계부 비서입니다. 이미지에 보이는 내용만 근거로 JSON으로만 답합니다.",
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
    },
  });

  const prompt = `오늘 날짜: ${today} (한국 시간 기준)

첨부된 이미지가 영수증(또는 카드 결제 내역/매출전표)이면 아래 정보를 추출하세요.

- isReceipt: 영수증·결제 내역이면 true, 전혀 관련 없는 이미지거나 글자를 알아볼 수 없으면 false.
- store: 가게(상호) 이름. 지점명이 있으면 함께 적어도 됩니다. 읽을 수 없으면 null.
- date: 결제 날짜 YYYY-MM-DD. 연도가 두 자리면 20xx로, 연도가 없으면 오늘 기준 가장 가까운 과거 연도로 해석합니다. 읽을 수 없으면 null.
- amount: 손님이 실제로 낸 최종 결제 금액(합계, 결제금액, 받을 금액)을 원 단위 양의 정수로. 소계·부가세·할인 전 금액·받은 돈·거스름돈은 사용하지 마세요. 읽을 수 없으면 null.
- category: 가게 종류와 구매 품목을 보고 아래 5개 중 정확히 하나를 고릅니다. 판단하기 어려우면 "기타".
${CATEGORY_GUIDE}

JSON 형식으로만 응답:
{"isReceipt":true,"store":"스타벅스 강남점","date":"2026-12-13","amount":12500,"category":"식비"}`;

  let responseText: string;
  try {
    responseText = await generateWithRetry(model, [
      prompt,
      { inlineData: { mimeType: file.type, data: imageBase64 } },
    ]);
  } catch (error) {
    console.error("[api/receipt] Gemini error:", error);
    return NextResponse.json({ error: friendlyApiError(error) }, { status: 502 });
  }

  const receipt = parseReceipt(responseText);
  if (!receipt) {
    return NextResponse.json(
      { error: "영수증을 이해하지 못했어요. 다시 한 번 올려 주세요." },
      { status: 502 },
    );
  }

  if (!receipt.isReceipt) {
    return NextResponse.json({
      reply: "영수증으로 보이지 않아요. 글자가 잘 보이는 영수증 사진을 다시 올려 주시겠어요?",
      saved: false,
    });
  }

  if (receipt.amount === null || receipt.amount <= 0) {
    return NextResponse.json({
      reply:
        "영수증에서 결제 금액을 읽지 못했어요. 합계 금액이 선명하게 보이도록 다시 찍어서 올려 주시겠어요?",
      saved: false,
    });
  }

  const dateFromReceipt =
    receipt.date && isValidDate(receipt.date) && receipt.date <= today ? receipt.date : null;
  const date = dateFromReceipt ?? today;
  const store = receipt.store ?? "영수증";

  const category = resolveCategory(receipt.category, store);

  const insertError = await insertExpense({
    date,
    amount: receipt.amount,
    description: store,
    category,
  });

  if (insertError) {
    console.error("[api/receipt] Supabase error:", insertError);
    return NextResponse.json({
      reply: "영수증은 읽었지만 저장하지 못했어요. 잠시 후 다시 시도해 주세요.",
      saved: false,
    });
  }

  const note = dateFromReceipt ? "" : "\n(영수증에서 날짜를 읽지 못해 오늘 날짜로 저장했어요.)";

  return NextResponse.json({
    reply: `영수증을 확인했어요!\n${formatKoreanDate(date)} ${store} ${formatWon(receipt.amount)}원을 저장했어요. (${category})${note}`,
    saved: true,
    expense: { date, amount: receipt.amount, description: store, category },
  });
}
