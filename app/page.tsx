"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";

type Expense = {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

export default function Home() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [ready, setReady] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "안녕하세요! 지출을 말씀해 주세요. 예: 오늘 점심 12,000원\n이번 달 얼마 썼는지처럼 궁금한 것도 물어보세요.",
    },
  ]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadExpenses = useCallback(async () => {
    const { data, error: fetchError } = await supabase
      .from("expenses")
      .select("id, created_at, date, amount, description")
      .order("created_at", { ascending: false });

    if (fetchError) {
      setError(fetchError.message);
      setExpenses([]);
      return;
    }

    setError(null);
    setExpenses((data ?? []) as Expense[]);
  }, []);

  useEffect(() => {
    void (async () => {
      await loadExpenses();
      setReady(true);
    })();
  }, [loadExpenses]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text,
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setSending(true);
    setError(null);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });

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
        await loadExpenses();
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

  return (
    <div className="mx-auto flex h-dvh w-full max-w-lg flex-col bg-[var(--background)]">
      <header className="shrink-0 px-5 pt-6 pb-4 sm:px-6 sm:pt-8">
        <h1 className="font-display text-center text-[1.5rem] font-semibold tracking-[-0.03em] text-[var(--ink)] sm:text-[1.75rem]">
          AI 가계부 챗봇
        </h1>
      </header>

      <section className="shrink-0 px-4 sm:px-5">
        <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
          <h2 className="text-sm font-medium text-[var(--muted)]">저장된 지출</h2>
          {ready && expenses.length > 0 ? (
            <p className="font-mono text-sm tabular-nums text-[var(--ink)]">
              {formatAmount(expenses.reduce((sum, item) => sum + item.amount, 0))}원
            </p>
          ) : null}
        </div>

        <div className="max-h-[28vh] overflow-y-auto overscroll-contain rounded-2xl bg-[var(--surface)] px-3 py-3 sm:max-h-[30vh]">
          {!ready ? (
            <p className="px-2 py-6 text-center text-sm text-[var(--muted)]">불러오는 중…</p>
          ) : expenses.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-[var(--muted)]">
              아직 저장된 지출이 없습니다.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {expenses.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl bg-[var(--elevated)] px-4 py-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-base font-medium tracking-tight text-[var(--ink)]">
                        {item.description}
                      </p>
                      <p className="mt-1 text-sm text-[var(--muted)]">{item.date}</p>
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
                  {message.text}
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
            placeholder="메시지를 입력하세요"
            disabled={sending}
            className="chat-input min-h-12 flex-1 rounded-xl bg-transparent px-3 text-base text-[var(--ink)] outline-none placeholder:text-[var(--placeholder)] disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="min-h-12 shrink-0 rounded-xl bg-[var(--accent)] px-4 text-base font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            전송
          </button>
        </div>
      </form>
    </div>
  );
}
