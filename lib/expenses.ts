import type { Category } from "./categories";
import { supabase } from "./supabase";

type DbError = { message?: string; code?: string } | null;

/** category 컬럼을 아직 추가하지 않은 DB인지 판별합니다. */
export function isMissingCategoryColumn(error: DbError) {
  if (!error) return false;
  const message = error.message ?? "";
  return /category/i.test(message) && /column|schema cache/i.test(message);
}

/**
 * 지출을 저장합니다. category 컬럼이 아직 없는 DB에서는 카테고리 없이 저장해서
 * 앱이 멈추지 않게 합니다. (SQL을 실행해 컬럼을 추가하면 자동으로 함께 저장됩니다.)
 */
export async function insertExpense(row: {
  date: string;
  amount: number;
  description: string;
  category: Category;
}) {
  const first = await supabase.from("expenses").insert(row);
  if (!isMissingCategoryColumn(first.error)) return first.error;

  console.warn("[expenses] category 컬럼이 없어 카테고리 없이 저장합니다. SQL을 실행해 주세요.");
  const retry = await supabase.from("expenses").insert({
    date: row.date,
    amount: row.amount,
    description: row.description,
  });
  return retry.error;
}
