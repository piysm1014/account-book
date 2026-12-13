"use client";

import dynamic from "next/dynamic";
import {
  ChangeEvent,
  FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import BudgetCard from "../components/BudgetCard";
import { CATEGORY_ORDER, categoryOf, type Category } from "../lib/categories";
import { isMissingCategoryColumn } from "../lib/expenses";
import { supabase } from "../lib/supabase";

const ExpenseCharts = dynamic(() => import("../components/ExpenseCharts"), {
  ssr: false,
  loading: () => (
    <p className="py-20 text-center text-base text-[var(--muted)] sm:text-sm">차트 불러오는 중…</p>
  ),
});

type Expense = {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
  category?: string | null;
};

type CategoryFilter = Category | "전체";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  imageUrl?: string;
};

const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** 휴대폰 사진은 용량이 커서 긴 변 1600px JPEG로 줄여 올립니다. */
async function prepareReceiptImage(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();

    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))),
        "image/jpeg",
        0.85,
      ),
    );
  } catch {
    // 브라우저가 이미지를 디코딩하지 못하면 원본을 그대로 보냅니다.
    return file;
  }
}

type SpeechRecognitionResultLike = {
  isFinal: boolean;
  [index: number]: { transcript: string };
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognition(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function speechErrorMessage(code: string) {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "마이크 사용이 차단되어 있어요. 브라우저 주소창에서 마이크 권한을 허용해 주세요.";
    case "no-speech":
      return "음성이 들리지 않았어요. 다시 한 번 말씀해 주세요.";
    case "audio-capture":
      return "마이크를 찾을 수 없어요. 마이크 연결을 확인해 주세요.";
    case "network":
      return "음성 인식 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.";
    default:
      return "음성 인식 중 문제가 생겼어요. 다시 시도해 주세요.";
  }
}

function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

const BUDGET_STORAGE_KEY = "ai-account-book-monthly-budget";
const BUDGET_CHANGE_EVENT = "budget-change";
const WARNING_PERCENT = 80;

function subscribeNever() {
  return () => {};
}

function subscribeBudget(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(BUDGET_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(BUDGET_CHANGE_EVENT, onChange);
  };
}

function readBudgetRaw() {
  return localStorage.getItem(BUDGET_STORAGE_KEY);
}

function parseBudget(raw: string | null) {
  const value = Number(raw);
  return raw !== null && Number.isInteger(value) && value > 0 ? value : null;
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function monthTotal(list: Expense[], month: string) {
  if (!month) return 0;
  return list
    .filter((item) => item.date.startsWith(month))
    .reduce((sum, item) => sum + item.amount, 0);
}

export default function Home() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [ready, setReady] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "안녕하세요! 지출을 말씀해 주세요. 예: 오늘 점심 12,000원\n영수증 사진을 올리면 금액을 자동으로 읽어 드려요.\n이번 달 얼마 썼는지처럼 궁금한 것도 물어보세요.",
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"chat" | "stats">("chat");
  const [listening, setListening] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("전체");
  // 브라우저에서만 알 수 있는 값들은 서버 렌더에서는 기본값을 쓰고, 브라우저에서 실제 값으로 바뀝니다.
  const speechSupported = useSyncExternalStore(
    subscribeNever,
    () => getSpeechRecognition() !== null,
    () => false,
  );
  const thisMonth = useSyncExternalStore(subscribeNever, currentMonthKey, () => "");
  const budgetRaw = useSyncExternalStore(subscribeBudget, readBudgetRaw, () => null);
  const budget = parseBudget(budgetRaw);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const sendRef = useRef<(text: string) => Promise<void>>(async () => {});

  const loadExpenses = useCallback(async () => {
    const query = (columns: string) =>
      supabase.from("expenses").select(columns).order("created_at", { ascending: false });

    let { data, error: fetchError } = await query(
      "id, created_at, date, amount, description, category",
    );
    if (isMissingCategoryColumn(fetchError)) {
      // category 컬럼을 아직 추가하지 않은 DB: 카테고리 없이 불러옵니다.
      ({ data, error: fetchError } = await query("id, created_at, date, amount, description"));
    }

    if (fetchError) {
      setError(fetchError.message);
      setExpenses([]);
      return null;
    }

    const list = (data ?? []) as unknown as Expense[];
    setError(null);
    setExpenses(list);
    return list;
  }, []);

  useEffect(() => {
    void (async () => {
      await loadExpenses();
      setReady(true);
    })();
  }, [loadExpenses]);

  function saveBudget(value: number | null) {
    if (value === null) {
      localStorage.removeItem(BUDGET_STORAGE_KEY);
    } else {
      localStorage.setItem(BUDGET_STORAGE_KEY, String(value));
    }
    window.dispatchEvent(new Event(BUDGET_CHANGE_EVENT));
  }

  /** 방금 저장한 지출로 예산 기준선(80%, 100%)을 넘었다면 채팅으로 알려줍니다. */
  function budgetAlertFor(before: number, after: number) {
    if (budget === null) return null;

    if (before <= budget && after > budget) {
      return `예산을 넘겼어요! 이번 달 예산 ${formatAmount(budget)}원보다 ${formatAmount(after - budget)}원 더 썼어요.`;
    }
    if (before * 100 < budget * WARNING_PERCENT && after * 100 >= budget * WARNING_PERCENT) {
      const percent = Math.floor((after / budget) * 100);
      return `이번 달 예산의 ${percent}%를 사용했어요. ${formatAmount(Math.max(budget - after, 0))}원 남았어요.`;
    }
    return null;
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    return () => recognitionRef.current?.abort();
  }, []);

  function toggleListening() {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }

    const Recognition = getSpeechRecognition();
    if (!Recognition || sending) return;

    setError(null);

    const recognition = new Recognition();
    recognition.lang = "ko-KR";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let finalText = "";
    let failed = false;

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalText += result[0].transcript;
        } else {
          interim += result[0].transcript;
        }
      }
      setInput((finalText + interim).trim());
    };

    recognition.onerror = (event) => {
      if (event.error === "aborted") return;
      failed = true;
      setError(speechErrorMessage(event.error));
    };

    recognition.onend = () => {
      recognitionRef.current = null;
      setListening(false);

      const text = finalText.trim();
      if (text && !failed) {
        void sendRef.current(text);
      }
    };

    recognitionRef.current = recognition;

    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setError("음성 인식을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.");
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(input);
  }

  async function sendMessage(rawText: string) {
    const text = rawText.trim();
    if (!text || sending) return;

    setInput("");
    await runRequest({ id: crypto.randomUUID(), role: "user", text }, () =>
      fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      }),
    );
  }

  async function handleReceiptSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || sending) return;

    if (!file.type.startsWith("image/")) {
      setError("이미지 파일만 올릴 수 있어요.");
      return;
    }

    const image = await prepareReceiptImage(file);
    if (image.size > MAX_UPLOAD_BYTES) {
      setError("사진 용량이 너무 커요. 8MB 이하의 사진을 올려 주세요.");
      return;
    }

    await runRequest(
      {
        id: crypto.randomUUID(),
        role: "user",
        text: "영수증 사진",
        imageUrl: URL.createObjectURL(image),
      },
      () => {
        const formData = new FormData();
        formData.append("image", image, "receipt.jpg");
        return fetch("/api/receipt", { method: "POST", body: formData });
      },
    );
  }

  async function runRequest(userMessage: ChatMessage, doFetch: () => Promise<Response>) {
    setMessages((prev) => [...prev, userMessage]);
    setSending(true);
    setError(null);

    try {
      const response = await doFetch();

      const data = (await response.json()) as {
        reply?: string;
        saved?: boolean;
        error?: string;
      };

      if (!response.ok || !data.reply) {
        throw new Error(data.error || "응답을 받지 못했습니다.");
      }

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: data.reply!,
        },
      ]);

      if (data.saved) {
        const before = monthTotal(expenses, thisMonth);
        const list = await loadExpenses();
        const alertText = list ? budgetAlertFor(before, monthTotal(list, thisMonth)) : null;

        if (alertText) {
          setMessages((prev) => [
            ...prev,
            { id: crypto.randomUUID(), role: "assistant", text: alertText },
          ]);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "오류가 발생했습니다.";
      setError(message);
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: `죄송해요. 처리 중 문제가 생겼어요. (${message})`,
        },
      ]);
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  // 음성 인식 콜백이 항상 최신 sendMessage를 부르도록 매 렌더 후 갱신합니다.
  useEffect(() => {
    sendRef.current = sendMessage;
  });

  const visibleExpenses =
    categoryFilter === "전체"
      ? expenses
      : expenses.filter((item) => categoryOf(item) === categoryFilter);

  return (
    <div className="mx-auto flex h-dvh w-full max-w-lg flex-col bg-[var(--background)]">
      <header className="shrink-0 px-5 pt-4 pb-3 sm:px-6 sm:pt-8 sm:pb-4">
        <h1 className="font-display text-center text-[1.5rem] font-semibold tracking-[-0.03em] text-[var(--ink)] sm:text-[1.75rem]">
          AI 가계부 챗봇
        </h1>
      </header>

      <div className="shrink-0 px-4 pb-3 sm:px-5">
        <div
          role="tablist"
          aria-label="화면 선택"
          className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--elevated)] p-1"
        >
          {(
            [
              ["chat", "채팅"],
              ["stats", "통계"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={view === value}
              onClick={() => setView(value)}
              className={`min-h-11 rounded-lg text-base font-medium transition-colors sm:min-h-10 sm:text-sm ${
                view === value
                  ? "bg-[var(--surface)] text-[var(--ink)]"
                  : "text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <BudgetCard
        spent={ready && thisMonth ? monthTotal(expenses, thisMonth) : null}
        budget={budget}
        onSave={saveBudget}
      />

      {view === "stats" ? (
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5">
          {!ready ? (
            <p className="py-20 text-center text-base text-[var(--muted)] sm:text-sm">
              불러오는 중…
            </p>
          ) : (
            <ExpenseCharts expenses={expenses} />
          )}
        </div>
      ) : null}

      <div className={view === "chat" ? "contents" : "hidden"}>
      <section className="shrink-0 px-4 sm:px-5">
        <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
          <h2 className="text-sm font-medium text-[var(--muted)]">
            {categoryFilter === "전체" ? "저장된 지출" : `${categoryFilter} 지출`}
          </h2>
          {ready && visibleExpenses.length > 0 ? (
            <p className="font-mono text-sm tabular-nums text-[var(--ink)]">
              {formatAmount(visibleExpenses.reduce((sum, item) => sum + item.amount, 0))}원
            </p>
          ) : null}
        </div>

        <div
          role="group"
          aria-label="카테고리 필터"
          className="-mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:-mx-5 sm:px-5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {(["전체", ...CATEGORY_ORDER] as CategoryFilter[]).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={categoryFilter === value}
              onClick={() => setCategoryFilter(value)}
              className={`min-h-10 shrink-0 rounded-full px-4 text-sm font-medium transition-colors ${
                categoryFilter === value
                  ? "bg-[var(--accent)] text-white"
                  : "bg-[var(--elevated)] text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              {value}
            </button>
          ))}
        </div>

        <div className="max-h-[18vh] overflow-y-auto overscroll-contain rounded-2xl bg-[var(--surface)] px-3 py-3 sm:max-h-[24vh]">
          {!ready ? (
            <p className="px-2 py-6 text-center text-sm text-[var(--muted)]">불러오는 중…</p>
          ) : expenses.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-[var(--muted)]">
              아직 저장된 지출이 없습니다.
            </p>
          ) : visibleExpenses.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-[var(--muted)]">
              {categoryFilter} 지출이 아직 없어요.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {visibleExpenses.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl bg-[var(--elevated)] px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-base font-medium tracking-tight text-[var(--ink)]">
                        {item.description}
                      </p>
                      <p className="mt-1 text-sm text-[var(--muted)]">
                        {item.date} · {categoryOf(item)}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-base font-medium tabular-nums text-[var(--ink)] sm:text-lg">
                      {formatAmount(item.amount)}
                      <span className="ml-0.5 text-sm font-normal text-[var(--muted)]">원</span>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="mt-4 flex min-h-0 flex-1 flex-col px-4 sm:px-5">
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain rounded-2xl bg-[var(--surface)] px-3 py-4 sm:px-4">
          <div className="flex flex-col gap-3">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[82%] whitespace-pre-wrap break-words rounded-2xl px-4 py-3 text-base leading-relaxed sm:text-[0.95rem] ${
                    message.role === "user"
                      ? "rounded-br-md bg-[var(--accent)] text-white"
                      : "rounded-bl-md bg-[var(--elevated)] text-[var(--ink)]"
                  }`}
                >
                  {message.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={message.imageUrl}
                      alt="업로드한 영수증"
                      className="max-h-56 w-auto max-w-full rounded-lg object-contain"
                    />
                  ) : (
                    message.text
                  )}
                </div>
              </div>
            ))}

            {sending ? (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-md bg-[var(--elevated)] px-4 py-3 text-sm text-[var(--muted)]">
                  입력 중…
                </div>
              </div>
            ) : null}

            <div ref={chatEndRef} />
          </div>
        </div>

        {error ? (
          <p className="mt-2 px-1 text-sm text-[var(--danger)]" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      <form
        onSubmit={handleSubmit}
        className="shrink-0 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-5"
      >
        <div className="flex items-end gap-2 rounded-2xl bg-[var(--surface)] p-2">
          <input
            ref={inputRef}
            type="text"
            lang="ko"
            inputMode="text"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? "듣고 있어요… 말씀해 주세요" : "메시지를 입력하세요"}
            disabled={sending}
            readOnly={listening}
            className="chat-input min-h-12 min-w-0 flex-1 rounded-xl bg-transparent px-3 text-base text-[var(--ink)] outline-none placeholder:text-[var(--placeholder)] disabled:opacity-60"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleReceiptSelected(e)}
            className="hidden"
            tabIndex={-1}
            aria-hidden="true"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={sending || listening}
            aria-label="영수증 사진 올리기"
            className="flex min-h-12 min-w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--elevated)] text-[var(--ink)] transition-colors hover:bg-[#e6e6e2] disabled:cursor-not-allowed disabled:opacity-40 sm:min-w-12"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <circle cx="8.5" cy="9" r="1.5" />
              <path d="m21 16-5-5L5 21" />
            </svg>
          </button>
          {speechSupported ? (
            <button
              type="button"
              onClick={toggleListening}
              disabled={sending}
              aria-label={listening ? "음성 입력 중지" : "음성으로 입력"}
              aria-pressed={listening}
              className={`flex min-h-12 min-w-11 shrink-0 items-center justify-center rounded-xl transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:min-w-12 ${
                listening
                  ? "animate-pulse bg-[var(--accent)] text-white"
                  : "bg-[var(--elevated)] text-[var(--ink)] hover:bg-[#e6e6e2]"
              }`}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0" />
                <path d="M12 18v4" />
              </svg>
            </button>
          ) : null}
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="min-h-12 shrink-0 rounded-xl bg-[var(--accent)] px-3 text-base font-medium sm:px-4 text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            전송
          </button>
        </div>
      </form>
      </div>
    </div>
  );
}
