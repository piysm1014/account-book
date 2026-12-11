"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

type Expense = {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
};

function todayString() {
  return new Date().toISOString().slice(0, 10);
}

function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

export default function Home() {
  const [date, setDate] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    setDate(todayString());

    void (async () => {
      await loadExpenses();
      setReady(true);
    })();
  }, [loadExpenses]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const parsedAmount = Number(amount.replace(/,/g, ""));
    if (!date || !description.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return;
    }

    setSaving(true);
    setError(null);

    const { error: insertError } = await supabase.from("expenses").insert({
      date,
      amount: parsedAmount,
      description: description.trim(),
    });

    setSaving(false);

    if (insertError) {
      setError(insertError.message);
      return;
    }

    setAmount("");
    setDescription("");
    setDate(todayString());
    await loadExpenses();
  }

  async function removeExpense(id: number) {
    setError(null);
    const { error: deleteError } = await supabase.from("expenses").delete().eq("id", id);

    if (deleteError) {
      setError(deleteError.message);
      return;
    }

    await loadExpenses();
  }

  const total = expenses.reduce((sum, item) => sum + item.amount, 0);

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col bg-[var(--background)]">
      <header className="w-full">
        <div className="mx-auto w-full max-w-lg px-5 pt-12 pb-2 sm:px-6 sm:pt-16">
          <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.03em] text-[var(--ink)] sm:text-[2rem]">
            나의 AI 가계부
          </h1>
          <p className="mt-3 text-base leading-relaxed text-[var(--muted)] sm:text-[0.95rem]">
            지출을 간단히 기록하세요.
          </p>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-12 px-5 py-10 sm:gap-14 sm:px-6 sm:py-12">
        <section className="w-full rounded-2xl bg-[var(--surface)] p-6 sm:p-8">
          <form onSubmit={handleSubmit} className="flex flex-col gap-7 sm:gap-6">
            <label className="flex flex-col gap-2.5">
              <span className="text-[0.95rem] font-medium tracking-tight text-[var(--ink)] sm:text-sm">
                날짜
              </span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
                className="h-14 w-full rounded-xl bg-[var(--elevated)] px-4 text-base text-[var(--ink)] outline-none transition focus:bg-[var(--field)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:h-12 sm:text-[0.95rem]"
              />
            </label>

            <label className="flex flex-col gap-2.5">
              <span className="text-[0.95rem] font-medium tracking-tight text-[var(--ink)] sm:text-sm">
                금액
              </span>
              <div className="relative">
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  step="1"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0"
                  required
                  className="h-14 w-full rounded-xl bg-[var(--elevated)] px-4 pr-12 font-mono text-base tabular-nums text-[var(--ink)] outline-none transition placeholder:text-[var(--placeholder)] focus:bg-[var(--field)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:h-12 sm:pr-10 sm:text-[0.95rem]"
                />
                <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-base text-[var(--muted)] sm:text-sm">
                  원
                </span>
              </div>
            </label>

            <label className="flex flex-col gap-2.5">
              <span className="text-[0.95rem] font-medium tracking-tight text-[var(--ink)] sm:text-sm">
                내용
              </span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="예: 점심 식사, 교통비"
                required
                maxLength={80}
                className="h-14 w-full rounded-xl bg-[var(--elevated)] px-4 text-base text-[var(--ink)] outline-none transition placeholder:text-[var(--placeholder)] focus:bg-[var(--field)] focus:ring-2 focus:ring-[var(--accent-soft)] sm:h-12 sm:text-[0.95rem]"
              />
            </label>

            <button
              type="submit"
              disabled={saving}
              className="mt-1 min-h-14 w-full rounded-xl bg-[var(--accent)] px-5 text-base font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-12 sm:text-sm"
            >
              {saving ? "저장 중…" : "저장하기"}
            </button>
          </form>

          {error ? (
            <p className="mt-6 text-base text-[var(--danger)] sm:text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </section>

        <section className="flex w-full flex-col gap-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--ink)]">
              지출 목록
            </h2>
            <p className="text-sm text-[var(--muted)] sm:text-[0.8125rem]">
              합계{" "}
              <span className="ml-1 font-mono text-base font-medium tabular-nums text-[var(--ink)] sm:text-[0.95rem]">
                {formatAmount(total)}원
              </span>
            </p>
          </div>

          {!ready ? (
            <p className="py-16 text-center text-base text-[var(--muted)] sm:text-sm">
              불러오는 중…
            </p>
          ) : expenses.length === 0 ? (
            <p className="py-16 text-center text-base text-[var(--muted)] sm:text-sm">
              아직 저장된 지출이 없습니다.
            </p>
          ) : (
            <ul className="flex w-full flex-col gap-3">
              {expenses.map((item) => (
                <li
                  key={item.id}
                  className="rounded-2xl bg-[var(--surface)] px-5 py-5 sm:px-6 sm:py-5"
                >
                  <div className="flex items-start justify-between gap-5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-lg font-medium tracking-tight text-[var(--ink)] sm:text-base">
                        {item.description}
                      </p>
                      <p className="mt-2 text-base text-[var(--muted)] sm:text-sm">{item.date}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-3">
                      <span className="font-mono text-xl font-medium tabular-nums tracking-tight text-[var(--ink)] sm:text-lg">
                        {formatAmount(item.amount)}
                        <span className="ml-0.5 text-base font-normal text-[var(--muted)] sm:text-sm">
                          원
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void removeExpense(item.id)}
                        className="min-h-10 rounded-lg px-2 text-base text-[var(--muted)] transition-colors hover:text-[var(--ink)] sm:min-h-8 sm:text-sm"
                        aria-label={`${item.description} 삭제`}
                      >
                        삭제
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
