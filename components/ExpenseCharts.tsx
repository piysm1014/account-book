"use client";

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CATEGORY_ORDER, categoryOf, type Category } from "../lib/categories";

type ExpenseLike = {
  date: string;
  amount: number;
  description: string;
  category?: string | null;
};

const MAX_MONTHS = 12;

const CATEGORY_COLORS: Record<Category, string> = {
  식비: "#1a1a18",
  교통: "#3f4a52",
  쇼핑: "#66757f",
  문화: "#9aaab3",
  기타: "#d3dbdf",
};

function formatAmount(amount: number) {
  return new Intl.NumberFormat("ko-KR").format(amount);
}

function formatAxisAmount(value: number) {
  if (value >= 10000) return `${Math.round((value / 10000) * 10) / 10}만`;
  return formatAmount(value);
}

function monthKey(date: string) {
  return date.slice(0, 7);
}

function nextMonth(key: string) {
  const [year, month] = key.split("-").map(Number);
  return month === 12
    ? `${year + 1}-01`
    : `${year}-${String(month + 1).padStart(2, "0")}`;
}

function monthLabel(key: string, showYear: boolean) {
  const [year, month] = key.split("-");
  return showYear ? `${year.slice(2)}.${month}` : `${Number(month)}월`;
}

function monthTitle(key: string) {
  const [year, month] = key.split("-");
  return `${year}년 ${Number(month)}월`;
}

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export default function ExpenseCharts({ expenses }: { expenses: ExpenseLike[] }) {
  const [selectedMonth, setSelectedMonth] = useState("all");

  const monthly = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of expenses) {
      const key = monthKey(item.date);
      totals.set(key, (totals.get(key) ?? 0) + item.amount);
    }

    const keys = [...totals.keys()].sort();
    if (keys.length === 0) return [];

    // 지출이 없는 달도 0원으로 채워 흐름이 끊기지 않게 합니다.
    const filled: { key: string; total: number }[] = [];
    for (let key = keys[0]; key <= keys[keys.length - 1]; key = nextMonth(key)) {
      filled.push({ key, total: totals.get(key) ?? 0 });
    }

    const recent = filled.slice(-MAX_MONTHS);
    const showYear = new Set(recent.map((item) => item.key.slice(0, 4))).size > 1;

    return recent.map((item) => ({
      ...item,
      label: monthLabel(item.key, showYear),
      title: monthTitle(item.key),
    }));
  }, [expenses]);

  const categoryData = useMemo(() => {
    const totals = new Map<Category, number>();
    for (const item of expenses) {
      if (selectedMonth !== "all" && monthKey(item.date) !== selectedMonth) continue;
      const category = categoryOf(item);
      totals.set(category, (totals.get(category) ?? 0) + item.amount);
    }

    const sum = [...totals.values()].reduce((a, b) => a + b, 0);

    return CATEGORY_ORDER.filter((category) => totals.has(category))
      .map((category) => ({
        name: category,
        value: totals.get(category) ?? 0,
        percent: sum > 0 ? ((totals.get(category) ?? 0) / sum) * 100 : 0,
      }))
      .sort((a, b) => b.value - a.value);
  }, [expenses, selectedMonth]);

  const monthOptions = useMemo(
    () => [...monthly].reverse().map((item) => ({ key: item.key, title: item.title })),
    [monthly],
  );

  const thisMonth = currentMonthKey();
  const thisMonthTotal = expenses
    .filter((item) => monthKey(item.date) === thisMonth)
    .reduce((sum, item) => sum + item.amount, 0);
  const grandTotal = expenses.reduce((sum, item) => sum + item.amount, 0);
  const pieTotal = categoryData.reduce((sum, item) => sum + item.value, 0);
  const lastKey = monthly[monthly.length - 1]?.key;

  if (expenses.length === 0) {
    return (
      <p className="py-20 text-center text-base text-[var(--muted)] sm:text-sm">
        아직 저장된 지출이 없어서 차트를 그릴 수 없어요.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4 pb-6">
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl bg-[var(--surface)] px-5 py-4">
          <p className="text-sm text-[var(--muted)]">이번 달</p>
          <p className="mt-1.5 font-mono text-xl font-medium tabular-nums text-[var(--ink)]">
            {formatAmount(thisMonthTotal)}
            <span className="ml-0.5 text-sm font-normal text-[var(--muted)]">원</span>
          </p>
        </div>
        <div className="rounded-2xl bg-[var(--surface)] px-5 py-4">
          <p className="text-sm text-[var(--muted)]">전체</p>
          <p className="mt-1.5 font-mono text-xl font-medium tabular-nums text-[var(--ink)]">
            {formatAmount(grandTotal)}
            <span className="ml-0.5 text-sm font-normal text-[var(--muted)]">원</span>
          </p>
        </div>
      </div>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-5 sm:px-5">
        <h2 className="px-1 text-base font-medium tracking-tight text-[var(--ink)]">
          월별 총 지출
        </h2>
        <div className="mt-4 h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthly} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} stroke="#ececE8" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fill: "#6b6b66", fontSize: 12 }}
              />
              <YAxis
                width={44}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "#6b6b66", fontSize: 12 }}
                tickFormatter={(value) => formatAxisAmount(Number(value))}
              />
              <Tooltip
                cursor={{ fill: "rgba(26,26,24,0.05)" }}
                contentStyle={{
                  borderRadius: 12,
                  border: "none",
                  boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
                  fontSize: 13,
                }}
                labelFormatter={(_, payload) => payload?.[0]?.payload?.title ?? ""}
                formatter={(value) => [`${formatAmount(Number(value))}원`, "지출"]}
              />
              <Bar dataKey="total" radius={[6, 6, 0, 0]} maxBarSize={36}>
                {monthly.map((item) => (
                  <Cell key={item.key} fill={item.key === lastKey ? "#1a1a18" : "#c9c9c3"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="rounded-2xl bg-[var(--surface)] px-4 py-5 sm:px-5">
        <div className="flex items-center justify-between gap-3 px-1">
          <h2 className="text-base font-medium tracking-tight text-[var(--ink)]">
            카테고리별 지출
          </h2>
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="카테고리 차트 기간"
            className="min-h-10 rounded-lg bg-[var(--elevated)] px-3 text-sm text-[var(--ink)] outline-none"
          >
            <option value="all">전체 기간</option>
            {monthOptions.map((option) => (
              <option key={option.key} value={option.key}>
                {option.title}
              </option>
            ))}
          </select>
        </div>

        {categoryData.length === 0 ? (
          <p className="py-14 text-center text-sm text-[var(--muted)]">
            이 기간에는 지출이 없어요.
          </p>
        ) : (
          <>
            <div className="relative mt-4 h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={categoryData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius="58%"
                    outerRadius="92%"
                    paddingAngle={categoryData.length > 1 ? 2 : 0}
                    stroke="none"
                  >
                    {categoryData.map((item) => (
                      <Cell key={item.name} fill={CATEGORY_COLORS[item.name]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      borderRadius: 12,
                      border: "none",
                      boxShadow: "0 4px 16px rgba(0,0,0,0.08)",
                      fontSize: 13,
                    }}
                    formatter={(value, name) => [`${formatAmount(Number(value))}원`, String(name)]}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xs text-[var(--muted)]">합계</span>
                <span className="font-mono text-lg font-medium tabular-nums text-[var(--ink)]">
                  {formatAmount(pieTotal)}원
                </span>
              </div>
            </div>

            <ul className="mt-4 flex flex-col gap-1">
              {categoryData.map((item) => (
                <li
                  key={item.name}
                  className="flex items-center justify-between gap-3 rounded-xl px-2 py-2.5"
                >
                  <span className="flex items-center gap-2.5 text-base text-[var(--ink)] sm:text-sm">
                    <span
                      className="size-3 shrink-0 rounded-full"
                      style={{ backgroundColor: CATEGORY_COLORS[item.name] }}
                    />
                    {item.name}
                  </span>
                  <span className="flex items-baseline gap-3">
                    <span className="font-mono text-base tabular-nums text-[var(--ink)] sm:text-sm">
                      {formatAmount(item.value)}원
                    </span>
                    <span className="w-12 text-right font-mono text-sm tabular-nums text-[var(--muted)]">
                      {item.percent.toFixed(0)}%
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
