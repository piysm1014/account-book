export const CATEGORIES = ["식비", "교통", "쇼핑", "문화", "기타"] as const;

export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_ORDER: Category[] = [...CATEGORIES];

export function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

/** Gemini 프롬프트에 넣는 분류 기준입니다. */
export const CATEGORY_GUIDE = `- 식비: 식사, 카페·커피, 간식, 배달, 술, 장보기(식료품)
- 교통: 택시, 버스, 지하철, 기차, 비행기, 주유, 주차, 통행료
- 쇼핑: 옷, 신발, 가방, 화장품, 전자제품, 생필품, 온라인 쇼핑, 선물
- 문화: 영화, 공연, 전시, 게임, 책, 여행, 취미, 구독 서비스(넷플릭스 등)
- 기타: 위에 해당하지 않는 모든 것 (병원, 약, 월세, 통신비, 보험 등)`;

/** 위에서부터 먼저 맞는 규칙이 적용됩니다. Gemini 분류가 없을 때(예전 데이터 등)만 씁니다. */
const RULES: [Category, RegExp][] = [
  [
    "교통",
    /택시|버스|지하철|전철|기차|ktx|srt|고속도로|주유|주차|통행료|톨게이트|교통|항공|비행기|렌터카|킥보드|따릉이/i,
  ],
  [
    "문화",
    /영화|넷플릭스|유튜브|게임|공연|콘서트|전시|여행|숙박|호텔|펜션|노래방|볼링|취미|도서|서점|책값|구독/,
  ],
  [
    "쇼핑",
    /옷|의류|신발|가방|쇼핑|마트|편의점|다이소|올리브영|화장품|생필품|가전|가구|쿠팡|온라인|선물|문구/,
  ],
  [
    "식비",
    /식비|식사|식당|외식|밥|점심|저녁|아침|야식|간식|커피|카페|스타벅스|라떼|음료|빵|디저트|치킨|피자|족발|고기|삼겹살|라면|국수|김밥|분식|떡볶이|햄버거|배달|술|맥주|소주|와인|초밥|마라|국밥|찌개|샌드위치|아이스크림|도시락|배민|맛집|베이커리/,
  ],
];

export function categorize(description: string): Category {
  for (const [category, pattern] of RULES) {
    if (pattern.test(description)) return category;
  }
  return "기타";
}

/** 저장된 카테고리가 있으면 그것을, 없으면(예전 데이터) 키워드로 추정합니다. */
export function categoryOf(item: { category?: string | null; description: string }): Category {
  return isCategory(item.category) ? item.category : categorize(item.description);
}

/** Gemini가 준 값이 유효하면 쓰고, 아니면 키워드로 추정합니다. */
export function resolveCategory(value: unknown, description: string): Category {
  return isCategory(value) ? value : categorize(description);
}
