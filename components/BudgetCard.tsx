"use client";

import { FormEvent, useState } from "react";

const WARNING_PERCENT = 80;
const MAX_BUDGET = 1_000_000_000;

function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

type Props = {
  /** 이번 달 지출 합계 (아직 불러오는 중이면 null) */
  spent: number | null;
  /** 설정된 월 예산 (없으면 null) */
  budget: number | null;
  onSave: (budget: number | null) => void;
};

export default function BudgetCard({ spent, budget, onSave }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  function startEditing() {
    setDraft(budget ? String(budget) : "");
    setFormError(null);
    setEditing(true);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Number(draft.replace(/,/g, ""));

    if (!Number.isInteger(value) || value <= 0) {
      setFormError("0보다 큰 금액을 숫자로 입력해 주세요.");
      return;
    }
    if (value > MAX_BUDGET) {
      setFormError("예산은 10억 원 이하로 입력해 주세요.");
      return;
    }

    onSave(value);
    setEditing(false);
  }

  function handleClear() {
    onSave(null);
    setEditing(false);
  }

  const used = spent ?? 0;
  const percent = budget ? Math.floor((used / budget) * 100) : 0;
  const isOver = budget !== null && used > budget;
  const isWarning = budget !== null && !isOver && used * 100 >= budget * WARNING_PERCENT;
  const barColor = isOver ? "var(--danger)" : isWarning ? "#d9822b" : "var(--accent)";
  const remaining = budget !== null ? budget - used : 0;

  return (
    <section className="shrink-0 px-4 pb-3 sm:px-5" aria-label="월 예산">
      <div className="rounded-2xl bg-[var(--surface)] px-4 py-3.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium text-[var(--muted)]">이번 달 예산</h2>
          {!editing ? (
            <button
              type="button"
              onClick={startEditing}
              className="-my-1 min-h-10 rounded-lg px-2.5 text-base text-[var(--muted)] transition-colors hover:text-[var(--ink)] sm:text-sm"
            >
              {budget ? "수정" : "설정"}
            </button>
          ) : null}
        </div>

        {editing ? (
          <form onSubmit={handleSubmit} noValidate className="mt-2 flex flex-col gap-2">
            <div className="relative">
              <input
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                autoFocus
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  setFormError(null);
                }}
                placeholder="예: 500000"
                aria-label="월 예산 금액"
                className="min-h-12 w-full rounded-xl bg-[var(--elevated)] px-4 pr-10 font-mono text-base tabular-nums text-[var(--ink)] outline-none placeholder:text-[var(--placeholder)]"
              />
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-base text-[var(--muted)] sm:text-sm">
                원
              </span>
            </div>
            {formError ? (
              <p className="px-1 text-sm text-[var(--danger)]" role="alert">
                {formError}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button
                type="submit"
                className="min-h-11 flex-1 rounded-xl bg-[var(--accent)] text-base font-medium text-white transition-colors hover:bg-[var(--accent-hover)] sm:text-sm"
              >
                저장
              </button>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="min-h-11 rounded-xl bg-[var(--elevated)] px-4 text-base text-[var(--ink)] transition-colors hover:bg-[#e6e6e2] sm:text-sm"
              >
                취소
              </button>
              {budget ? (
                <button
                  type="button"
                  onClick={handleClear}
                  className="min-h-11 rounded-xl px-3 text-base text-[var(--danger)] sm:text-sm"
                >
                  해제
                </button>
              ) : null}
            </div>
          </form>
        ) : budget && spent === null ? (
          <p className="mt-1.5 text-base text-[var(--muted)] sm:text-sm">불러오는 중…</p>
        ) : budget ? (
          <>
            <div className="mt-1.5 flex items-baseline justify-between gap-3">
              <p className="font-mono text-base tabular-nums text-[var(--ink)]">
                {formatAmount(used)}
                <span className="text-[var(--muted)]"> / {formatAmount(budget)}원</span>
              </p>
              <p
                className="font-mono text-lg font-medium tabular-nums"
                style={{ color: isOver || isWarning ? barColor : "var(--ink)" }}
              >
                {percent}%
              </p>
            </div>

            <div
              className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--elevated)]"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.min(percent, 100)}
              aria-label="예산 사용률"
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.min(percent, 100)}%`, backgroundColor: barColor }}
              />
            </div>

            {isOver ? (
              <p className="mt-2.5 text-base font-medium text-[var(--danger)] sm:text-sm" role="alert">
                예산을 {formatAmount(used - budget)}원 초과했어요!
              </p>
            ) : isWarning ? (
              <p className="mt-2.5 text-base font-medium sm:text-sm" style={{ color: barColor }} role="alert">
                예산의 {percent}%를 사용했어요. {formatAmount(remaining)}원 남았어요.
              </p>
            ) : (
              <p className="mt-2.5 text-base text-[var(--muted)] sm:text-sm">
                {formatAmount(remaining)}원 남았어요.
              </p>
            )}
          </>
        ) : (
          <p className="mt-1.5 text-base text-[var(--muted)] sm:text-sm">
            월 예산을 정하면 사용 비율을 보여드려요.
          </p>
        )}
      </div>
    </section>
  );
}
