// 產生給 AI 的提示詞（老師複製貼到自己慣用的 AI），以及把 AI 回的 JSON 收回來。
// 提示詞裡只放去識別化的內容：學生用代號，不放姓名、學校、班級。

const bullet = (items) => items.map((r) => `- ${r.text}`).join('\n');
const codeList = (obj) => Object.entries(obj ?? {}).map(([k, v]) => `${k}＝${v}`).join('、');

/**
 * input：{ studentCode, grade, materialGrade, schoolYear, semester, domain, materials,
 *          periods: [{ label, start, end, units }], units, strengths, weaknesses, needs,
 *          special: [{ name, mode: '融入'|'獨立', notes }], extra }
 */
export function buildGoalPrompt({ rules, codes, input }) {
  const i = input ?? {};
  const periods = (i.periods ?? []).filter((p) => p.label || p.start || p.units);
  const special = (i.special ?? []).filter((s) => s.name);
  const lines = [];
  lines.push('你是熟悉臺灣十二年國教特殊教育課程的特教老師助手。請依下面的學生現況與課程進度，草擬一個領域的 IEP 學年目標與學期目標，只回傳 JSON。');
  lines.push('');
  lines.push('【基本資料】（已去識別化）');
  lines.push(`- 學生代號：${i.studentCode || '學生'}；就讀年級：${i.grade || '未填'}；實際教材程度：${i.materialGrade || '未填'}`);
  lines.push(`- ${i.schoolYear || ''}學年度第${i.semester || ''}學期；領域：${i.domain || '未填'}；教材版本：${i.materials || '未填'}`);
  if (periods.length) {
    lines.push('- 評量區間：');
    periods.forEach((p, k) => lines.push(`  ${k + 1}. ${p.label || `區間 ${k + 1}`}：${p.start || '?'} 到 ${p.end || '?'}；單元：${p.units || '依課程計畫'}`));
  }
  lines.push('');
  lines.push('【學生現況】');
  lines.push(`- 優勢：${i.strengths || '未填'}`);
  lines.push(`- 弱勢：${i.weaknesses || '未填'}`);
  lines.push(`- 需求與支持：${i.needs || '未填'}`);
  lines.push('');
  lines.push('【本學期單元與重點】');
  lines.push(i.units || '（未提供；請只寫通用目標，並在 checks 列出需要老師補的單元資訊）');
  lines.push('');
  lines.push('【特殊需求領域】');
  lines.push(
    special.length
      ? special.map((s) => `- ${s.name}（${s.mode === '獨立' ? '獨立開課' : '融入本領域'}）：${s.notes || '請依現況提出，並在 checks 請老師確認'}`).join('\n')
      : '- 無另外指定。若現況顯示需要，請在本領域融入一條特需學年目標（例如學習策略），並在 checks 說明理由。',
  );
  if (i.extra) {
    lines.push('');
    lines.push('【老師補充】');
    lines.push(i.extra);
  }
  lines.push('');
  lines.push('【寫法規則】');
  lines.push(bullet([...(rules?.writing ?? []), ...(rules?.structure ?? [])]));
  lines.push('');
  lines.push('【日期與評量規則】');
  lines.push(bullet([...(rules?.dates ?? []), ...(rules?.assessment ?? [])]));
  if (codes) {
    lines.push('');
    lines.push('【代碼（只能用這些）】');
    lines.push(`- 評量方式 method：${codeList(codes.method)}`);
    lines.push(`- 評量支持 support：${codeList(codes.support)}`);
    lines.push(`- 評量標準 standard：${codeList(codes.standard)}`);
    if (rules?.methodHints?.length) lines.push(`- 方式選法：${rules.methodHints.map((h) => `${h.behavior}→${h.method}`).join('；')}`);
    if (codes.spanFormat) lines.push(`- 起訖日期 span 格式：${codes.spanFormat}`);
  }
  lines.push('');
  lines.push('【輸出格式】只回傳一個 JSON 物件，不要加說明文字或 Markdown 圍欄：');
  lines.push(
    JSON.stringify(
      {
        goalTables: [
          {
            domain: i.domain || '語文（國語文）',
            integrated: special.filter((s) => s.mode !== '獨立').map((s) => s.name).join('、'),
            annualGoals: ['能……。', '在視覺提示下，能……。（學習策略）'],
            semesterGoals: [{ annual: '1', goal: '在圖片提示下，能……。', span: codes?.spanFormat ?? '115.09.01｜115.10.20', method: 'B', support: 'P', standard: '4' }],
          },
        ],
        checks: ['需要老師確認的事項'],
      },
      null,
      2,
    ),
  );
  lines.push('annualGoals 不要自己加編號；semesterGoals 的 annual 填對應學年目標的序號（從 1 開始）。');
  return lines.join('\n');
}

/**
 * 現況提示詞。options：表上每個項目可勾的選項（由 listProfileOptions 取得）。
 * input：{ studentCode, grade, observations: { 項目名稱: 老師觀察 }, general }
 */
export function buildProfilePrompt({ rules, options, input }) {
  const i = input ?? {};
  const lines = [];
  lines.push('你是熟悉臺灣特殊教育的特教老師助手。請依老師的觀察，草擬 IEP「學生現況描述、需求評估」與「優弱勢、對普通班適應的影響」，只回傳 JSON。');
  lines.push('只根據老師提供的觀察寫，不要補老師沒說的事；資訊不足的地方列在 checks。');
  lines.push('');
  lines.push(`【學生】代號 ${i.studentCode || '學生'}；年級 ${i.grade || '未填'}`);
  if (i.general) lines.push(`【整體觀察】${i.general}`);
  lines.push('');
  lines.push('【各項目的老師觀察與表上可勾選的選項】');
  for (const item of options?.items ?? []) {
    const obs = i.observations?.[item.name];
    lines.push(`■ ${item.name}`);
    lines.push(`  老師觀察：${obs || '（未提供，請不要勾選，也不要寫補充說明）'}`);
    if (item.description.length) lines.push(`  現況可勾選（check 只能從這裡選，原字照抄）：${item.description.join('｜')}`);
    if (item.needs.length) lines.push(`  需求評估可勾選（needsCheck 只能從這裡選，原字照抄）：${item.needs.join('｜')}`);
    else lines.push('  這張表沒有需求評估的勾選項，不要寫 needsCheck。');
  }
  if (options?.strengths?.length) lines.push(`■ 優勢／弱勢可勾選（strengths、weaknesses 只能從這裡選）：${options.strengths.join('｜')}`);
  if (rules?.consistency?.length) {
    lines.push('');
    lines.push('【規則】');
    lines.push(bullet(rules.consistency));
    lines.push('- 每個勾選的優勢、弱勢都要在說明裡簡要交代。');
    lines.push('- 「對普通班適應的影響」一定要寫，說明障礙特質對普通班學習、同儕互動、課堂參與的影響。');
  }
  lines.push('');
  lines.push('【輸出格式】只回傳一個 JSON 物件：');
  lines.push(
    JSON.stringify(
      {
        profile: {
          items: { 學業能力: { check: ['……'], supplement: '補充說明（一到三句）', needsCheck: ['……'] } },
          strengths: ['……'],
          strengthsNote: '……',
          weaknesses: ['……'],
          weaknessesNote: '……',
          impact: '……',
        },
        checks: ['需要老師確認的事項'],
      },
      null,
      2,
    ),
  );
  return lines.join('\n');
}

/** 從 AI 的回覆抓出 JSON：容許前後有說明文字或 ```json 圍欄。 */
export function parseAiJson(text) {
  const s = String(text ?? '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('找不到 JSON。請確認貼上的是 AI 回覆的完整內容。');
  const raw = body.slice(start, end + 1);
  try {
    return JSON.parse(raw);
  } catch (e) {
    // 常見：全形引號、結尾多逗號
    const fixed = raw.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(fixed);
    } catch {
      throw new Error(`JSON 格式有誤：${e.message}`);
    }
  }
}

/** 把 AI 回的目標整理成 fill@1 的 goalTables，補上只留在本機的欄位（學生代號、班級、教學者）。 */
export function toGoalTables(ai, local = {}) {
  const tables = Array.isArray(ai?.goalTables) ? ai.goalTables : ai?.domain ? [ai] : [];
  return tables.map((t) => ({
    schoolYear: local.schoolYear ?? t.schoolYear ?? '',
    semester: local.semester ?? t.semester ?? '',
    domain: t.domain ?? local.domain ?? '',
    integrated: t.integrated ?? '',
    student: local.student ?? '',
    class: local.class ?? '',
    teacher: local.teacher ?? '',
    annualGoals: (t.annualGoals ?? []).map((g) => (typeof g === 'string' ? g : g.goal ?? '')).map((g) => g.replace(/^\s*\d+\s*[.．、]\s*/, '')),
    semesterGoals: (t.semesterGoals ?? []).map((g) => ({
      annual: String(g.annual ?? g.annual_code ?? ''),
      goal: g.goal ?? '',
      span: g.span ?? '',
      method: Array.isArray(g.method ?? g.assessment_methods) ? (g.method ?? g.assessment_methods).join('、') : g.method ?? '',
      support: Array.isArray(g.support ?? g.supports) ? (g.support ?? g.supports).join('、') : g.support ?? '',
      standard: String(g.standard ?? g.criterion ?? ''),
    })),
  }));
}
