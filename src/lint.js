// 目標檢查：依資料包規則檢查 fill@1 資料，給老師看哪裡要改。不改資料。

const DATE = /(?<!\d)(\d{2,3})\s*[.／/年-]\s*(\d{1,2})\s*[.／/月-]\s*(\d{1,2})\s*日?/;
const SPAN = new RegExp(`${DATE.source}\\s*[｜|~～\\-－–—至到]+\\s*${DATE.source}`);
const SPECIAL = /（(學習策略|社會技巧|生活管理|溝通訓練|定向行動|點字|功能性動作訓練|輔助科技應用|職業教育|情意發展|領導才能|創造力|獨立研究)）\s*[。.]?\s*$/;

/** 「115.09.01」→ 比較用的數字 1150901。 */
export function parseDate(s) {
  const m = String(s ?? '').match(DATE);
  if (!m) return null;
  const [, y, mo, d] = m.map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return y * 10000 + mo * 100 + d;
}

export function parseSpan(s) {
  const m = String(s ?? '').match(SPAN);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  const a = n[0] * 10000 + n[1] * 100 + n[2];
  const b = n[3] * 10000 + n[4] * 100 + n[5];
  return { start: a, end: b };
}

/** 兩個民國日期相差幾天（約略，用來判斷跨幾週）。 */
function days(a, b) {
  const toDate = (n) => new Date(Math.floor(n / 10000) + 1911, (Math.floor(n / 100) % 100) - 1, n % 100);
  return Math.round((toDate(b) - toDate(a)) / 86400000);
}

const codesOf = (v) =>
  (Array.isArray(v) ? v : String(v ?? '').split(/[、,，\s/]+/))
    .map((x) => String(x).trim())
    .filter(Boolean);

/**
 * 回傳 [{ level: 'error'|'warn', where, rule, message }]。
 * codes：縣市代碼表（data/v1/codes/*.json），沒給就不檢查代碼。
 */
export function lintFillData(data, { codes } = {}) {
  const out = [];
  const push = (level, where, rule, message) => out.push({ level, where, rule, message });

  (data.goalTables ?? []).forEach((t, ti) => {
    const tag = `${t.domain ?? `第 ${ti + 1} 張表`}`;
    const annual = t.annualGoals ?? [];
    const semester = t.semesterGoals ?? [];
    if (!annual.length) push('warn', tag, 'annual', '沒有學年目標。');
    if (!semester.length) push('warn', tag, 'semester', '沒有學期目標。');

    const annualSpecial = annual.map((g) => String(g).match(SPECIAL)?.[1] ?? null);
    annual.forEach((g, i) => {
      if (/^(培養|增進|提升|加強|建立|發展)/.test(String(g).replace(/^[\d.．、\s]+/, '')))
        push('warn', `${tag} 學年目標 ${i + 1}`, 'learner-subject', '以學生為主語，寫學生「能做到什麼」，不寫「培養」「提升」。');
    });

    const spans = [];
    semester.forEach((g, i) => {
      const where = `${tag} 學期目標 ${i + 1}`;
      const text = String(g.goal ?? '');
      if (!text.trim()) push('error', where, 'empty', '目標文字是空的。');
      if (/並能|且能|以及|並且能/.test(text)) push('warn', where, 'single-outcome', '一個目標只寫一個行為，「並能／且能／以及」後面的行為請拆成另一條。');
      if (/\d+\s*[%％]|百分之|正確率|答對率|(?:[一二兩三四五六七八九十]|\d+)\s*成(?![為功績長語員立就熟不果因分效])|連續\s*[一二三四五六七八九十\d]+\s*次|[一二三四五六七八九十\d]+\s*次中/.test(text))
        push('warn', where, 'no-criterion-in-text', '正確率、百分比或次數不要寫在目標句，放在評量標準欄。');
      if (/^(培養|增進|提升|加強|建立|發展)/.test(text)) push('warn', where, 'learner-subject', '以學生為主語，寫學生「能做到什麼」。');

      const a = Number(String(g.annual ?? '').match(/\d+/)?.[0] ?? NaN);
      if (!a || a > annual.length) push('error', where, 'annual-ref', `對應學年目標「${g.annual ?? ''}」不存在。`);
      else if (annualSpecial[a - 1] && !SPECIAL.test(text))
        push('warn', where, 'special-needs-separate', `對應的學年目標是特需（${annualSpecial[a - 1]}），學期目標句末也要加註「（${annualSpecial[a - 1]}）」。`);

      if (codes) {
        const std = String(g.standard ?? '').trim();
        if (!std) push('warn', where, 'criterion-4-5', '沒有評量標準。');
        else if (!codes.standard?.[std]) push('error', where, 'criterion-4-5', `評量標準「${std}」不在表上的選項（${Object.keys(codes.standard ?? {}).join('、')}），不要設 3 以下。`);
        for (const [key, label] of [['method', '評量方式'], ['support', '評量支持']]) {
          const list = codesOf(g[key]);
          if (!list.length) push('warn', where, 'one-code', `沒有${label}代碼。`);
          for (const c of list) if (!codes[key]?.[c]) push('error', where, 'codes', `${label}代碼「${c}」不在表上的選項（${Object.keys(codes[key] ?? {}).join('、')}）。`);
          if (list.length > 1) push('warn', where, 'one-code', `${label}填了 ${list.length} 個代碼，建議只填最符合的一個。`);
        }
      }

      if (g.span) {
        const s = parseSpan(g.span);
        if (!s) push('warn', where, 'span-format', `起訖日期「${g.span}」看不懂，請寫成「115.09.01｜115.10.20」。`);
        else {
          if (s.start > s.end) push('error', where, 'span-order', '起始日期晚於結束日期。');
          spans.push(g.span.replace(/\s/g, ''));
          const long = days(s.start, s.end) > 70;
          if (long && !SPECIAL.test(text)) push('warn', where, 'span-by-unit', '起訖超過 10 週，建議依單元或段考切成 2 到 4 週一段（融入特需目標例外）。');
          for (const d of g.dates ?? []) {
            const n = parseDate(d);
            if (n && (n < s.start || n > s.end)) push('error', where, 'assess-in-span', `評量日期「${d}」不在起訖日期內。`);
          }
        }
      } else push('warn', where, 'span', '沒有起訖日期。');

      const filledDates = (g.dates ?? []).filter((d) => String(d).trim());
      if (filledDates.length && new Set(filledDates).size < filledDates.length) push('warn', where, 'assess-twice', '同一個目標的評量日期重複。');
      for (const r of g.results ?? []) {
        if (/^[OXＯＸ○×✓✗]$/i.test(String(r).trim())) push('error', where, 'record-levels', '評量結果寫等級（1 到 5），不寫 O、X。');
      }
      if (g.decision && !['P', 'C', 'A'].includes(String(g.decision).trim())) push('warn', where, 'decision', '教學決定請填 P、C 或 A。');
      if (String(g.decision).trim() === 'C' && !String(g.note ?? '').trim()) push('warn', where, 'decision', '教學決定 C 要在備註說明原因。');
    });

    if (spans.length >= 3 && new Set(spans).size === 1) push('warn', tag, 'span-by-unit', '所有目標的起訖日期都一樣，請依單元或段考進度切分。');
  });

  const hasSpecial = (data.goalTables ?? []).some(
    (t) => (t.annualGoals ?? []).some((g) => SPECIAL.test(String(g))) || /學習策略|社會技巧|生活管理|特殊需求/.test(`${t.domain ?? ''}${t.integrated ?? ''}`),
  );
  if ((data.goalTables ?? []).length && !hasSpecial)
    push('warn', '整份', 'special-needs-required', '沒有任何特需目標。沒有單獨開特需課的學生，要在學科目標裡融入特需目標並加註，例如「（學習策略）」。');

  return out;
}
