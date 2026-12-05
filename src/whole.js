// 一次產出整份 IEP：總提示詞、讀回 AI 回覆（含截斷偵測與接續）、整理成 fill@1。
// 提示詞只放去識別化後的學生資料與代號；學生姓名、班級、教學者只留在本機。
import { toGoalTables } from './prompt.js';

/** 常見領域。特需領域單獨開課時也是一個領域。 */
export const DOMAIN_CHOICES = {
  學科: ['語文（國語文）', '語文（英語文）', '數學', '社會', '自然科學', '生活課程', '健康與體育', '藝術', '綜合活動', '科技'],
  特需: ['學習策略', '社會技巧', '生活管理', '溝通訓練', '功能性動作訓練', '輔助科技應用', '職業教育'],
};

const bullet = (items) => items.map((r) => `- ${r.text}`).join('\n');
const codeList = (obj) => Object.entries(obj ?? {}).map(([k, v]) => `${k}＝${v}`).join('、');
const block = (title, text) => [`=== ${title} ===`, String(text ?? '').trim() || '（空白）', `=== ${title} 結束 ===`].join('\n');

/**
 * input：{ studentCode, grade, schoolYear, semester, semesterStart, semesterEnd,
 *          domains: [{ name, materials }], students: [{ name, text }], notes,
 *          plan, materials: [{ name, text }], attachments: [檔名] }
 * options：空白表上的現況選項（listProfileOptions），沒有空白表時可省略。
 * part：'all'（整份，預設）、'goals'（只寫目標；用金鑰時一個領域一次）、'profile'（只寫現況）。
 * rewrite：{ table, request }，只在 part 'goals' 時用：附上目前的內容與老師的修改要求，請 AI 重寫這個領域。
 */
export function buildWholePrompt({ rules, codes, options, input, part = 'all', rewrite }) {
  const i = input ?? {};
  const goals = part !== 'profile';
  const profile = part !== 'goals';
  const domains = (i.domains ?? []).filter((d) => d.name);
  const students = (i.students ?? []).filter((s) => String(s.text ?? '').trim());
  const materials = (i.materials ?? []).filter((m) => String(m.text ?? '').trim());
  const attachments = i.attachments ?? [];
  const items = options?.items ?? [];
  const L = [];

  const task = {
    all: '一次草擬整份 IEP：每個領域的學年目標與學期目標，以及學生現況',
    goals: rewrite ? '依老師的要求，重寫下面這個領域的學年目標與學期目標' : '草擬下面領域的學年目標與學期目標',
    profile: '草擬 IEP 的學生現況（各項目勾選與補充說明、優弱勢、對普通班適應的影響）',
  }[part];
  L.push(`你是熟悉臺灣十二年國教特殊教育課程的特教老師助手。請依下面已去識別化的學生資料${goals ? '、課程計畫與教材' : ''}，${task}。只回傳一個 JSON。`);
  L.push('只根據這裡提供的資料寫，不要編造資料裡沒有的事實、生字表或數量；資訊不足的地方照常草擬通用寫法，並在 checks 列出要老師確認的事項。');
  L.push('');
  L.push('【基本資料】');
  L.push(`- 學生代號：${i.studentCode || '學生'}；就讀年級：${i.grade || '未填'}`);
  L.push(`- ${i.schoolYear || ''}學年度第${i.semester || ''}學期，從 ${i.semesterStart || '（未填）'} 到 ${i.semesterEnd || '（未填）'}`);
  if (goals) {
    L.push('');
    L.push('【要寫的領域】每個領域輸出一張 goalTables，名稱照抄：');
    domains.forEach((d, k) => L.push(`${k + 1}. ${d.name}${d.materials ? `（教材：${d.materials}）` : ''}`));
    if (!domains.length) L.push('（老師沒有勾選，請依學生資料判斷需要的領域，並在 checks 說明）');
    L.push('');
    L.push('【評量區間】');
    L.push('- 每個領域依課程計畫的週次與單元，切成每段約 2 到 4 週的評量區間，起訖日期都要落在學期內；沒有課程計畫時依教科書單元順序平均切分，並在 checks 提醒老師核對日期。');
    L.push('- 每一條學年目標在每個評量區間都至少要有一條學期目標，學期目標的 span 就是它所在區間的起訖。');
  }
  if (rewrite) {
    L.push('');
    L.push('【目前的內容】');
    L.push(JSON.stringify({ domain: rewrite.table.domain, integrated: rewrite.table.integrated ?? '', annualGoals: rewrite.table.annualGoals, semesterGoals: rewrite.table.semesterGoals }, null, 2));
    L.push('');
    L.push('【老師的修改要求】');
    L.push(String(rewrite.request ?? '').trim() || '依下面的規則全面檢查並改寫，修正不符合規則的地方。');
  }
  L.push('');
  L.push('【學生資料】（已去識別化；姓名已換成遮蔽字或代號，不要猜測真實身分）');
  if (students.length) students.forEach((s) => L.push(block(s.name || '學生資料', s.text)));
  else L.push('（沒有提供檔案）');
  if (String(i.notes ?? '').trim()) {
    L.push('');
    L.push('【老師補充觀察】');
    L.push(String(i.notes).trim());
  }
  if (goals) {
    L.push('');
    L.push('【課程計畫與教材】');
    if (String(i.plan ?? '').trim()) L.push(block('老師貼上的課程計畫或進度', i.plan));
    materials.forEach((m) => L.push(block(m.name || '教材', m.text)));
    if (attachments.length) L.push(`- 老師另外在這則對話附上了檔案：${attachments.join('、')}。請一併閱讀；如果你看不到附件，請在 checks 說明。`);
    if (!String(i.plan ?? '').trim() && !materials.length && !attachments.length) L.push('（沒有提供；請寫通用目標，並在 checks 列出需要老師補的單元資訊）');
    L.push('');
    L.push('【目標寫法規則】');
    L.push(bullet([...(rules?.writing ?? []), ...(rules?.structure ?? [])]));
    L.push('');
    L.push('【日期與評量規則】');
    L.push(bullet([...(rules?.dates ?? []), ...(rules?.assessment ?? [])]));
    if (codes) {
      L.push('');
      L.push('【代碼（只能用這些）】');
      L.push(`- 評量方式 method：${codeList(codes.method)}`);
      L.push(`- 評量支持 support：${codeList(codes.support)}`);
      L.push(`- 評量標準 standard：${codeList(codes.standard)}`);
      if (rules?.methodHints?.length) L.push(`- 方式選法：${rules.methodHints.map((h) => `${h.behavior}→${h.method}`).join('；')}`);
      if (codes.spanFormat) L.push(`- 起訖日期 span 格式：${codes.spanFormat}`);
    }
  }
  if (profile) {
    L.push('');
    L.push('【學生現況】');
    if (items.length) {
      L.push('依學生資料填表上的現況項目。check、needsCheck、strengths、weaknesses 只能從下面列的選項原字照抄；資料沒提到的項目不要勾、不要寫。');
      for (const item of items) {
        L.push(`■ ${item.name}`);
        if (item.description.length) L.push(`  現況可勾選（check）：${item.description.join('｜')}`);
        if (item.needs.length) L.push(`  需求評估可勾選（needsCheck）：${item.needs.join('｜')}`);
        else L.push('  這張表沒有需求評估的勾選項，不要寫 needsCheck。');
      }
      if (options?.strengths?.length) L.push(`■ 優勢／弱勢可勾選（strengths、weaknesses）：${options.strengths.join('｜')}`);
    } else {
      L.push('老師沒有提供空白表的現況項目。請用「學業能力」「溝通能力」「社會情緒」「生活自理」「感官功能」「動作能力」「健康狀況」「認知能力」等項目寫 supplement，不要寫 check、needsCheck。');
    }
    if (rules?.consistency?.length) L.push(bullet(rules.consistency));
    L.push('- 每個勾選的優勢、弱勢都要在說明裡簡要交代；「對普通班適應的影響」一定要寫。');
  }
  L.push('');
  L.push('【輸出格式】只回傳一個 JSON 物件，不要加說明文字或 Markdown 圍欄。內容很長也要完整寫完，不要用「……」或「同上」省略：');
  const example = {};
  if (goals)
    example.goalTables = [
      {
        domain: rewrite?.table.domain ?? domains[0]?.name ?? '語文（國語文）',
        integrated: '學習策略',
        annualGoals: ['能……。', '在視覺提示下，能……。（學習策略）'],
        semesterGoals: [{ annual: '1', goal: '在圖片提示下，能……。', span: codes?.spanFormat ?? '115.09.01｜115.10.20', method: 'B', support: 'P', standard: '4' }],
      },
    ];
  if (profile)
    example.profile = {
      items: { [items[0]?.name ?? '學業能力']: { check: ['……'], supplement: '一到三句', needsCheck: ['……'] } },
      strengths: ['……'],
      strengthsNote: '……',
      weaknesses: ['……'],
      weaknessesNote: '……',
      impact: '……',
    };
  example.checks = ['需要老師確認的事項'];
  L.push(JSON.stringify(example, null, 2));
  if (goals) L.push(`annualGoals 不要自己加編號；semesterGoals 的 annual 填對應學年目標的序號（從 1 開始）。${part === 'all' ? 'goalTables 依上面領域的順序輸出，最後才輸出 profile 與 checks。' : ''}`);
  return L.join('\n');
}

/** 回覆被截斷時，請 AI 接著寫的提示。 */
export const CONTINUE_PROMPT = '你上一則回覆在中途被截斷了。請從被截斷的那個字之後直接接著輸出，不要重複前面已經輸出的內容，不要加任何說明文字或 ``` 圍欄，一直寫到 JSON 結束。';

/** 從第一個「{」開始掃描（略過字串裡的括號），回傳 { start, end, depth }：end 是深度回到 0 的位置，沒回到 0 時 depth > 0。 */
export function jsonSpan(s, from = 0) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  const start = s.indexOf('{', from);
  if (start < 0) return { start: -1, end: -1, depth: -1 };
  for (let k = start; k < s.length; k += 1) {
    const ch = s[k];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) return { start, end: k, depth: 0 };
    }
  }
  return { start, end: -1, depth };
}

/** 相容舊名稱：最後還有幾層沒關。 */
export const openDepth = (s) => jsonSpan(s).depth;

/**
 * 讀 AI 的整份回覆。可以是一段，或原本的回覆後面接著貼上「接著寫」的內容。
 * 回傳 { ok: true, data } 或 { ok: false, truncated, message }。
 */
export function parseWholeReply(text) {
  // 接續貼上時，每段可能各有自己的 ``` 圍欄：全部拿掉再接起來
  const joined = String(text ?? '')
    .replace(/```[a-zA-Z]*\s*/g, '')
    .trim();
  // 前面的說明文字也可能有「{」：從每個「{」試起，第一個能完整讀出物件的就是答案
  let truncated = false;
  let last = null;
  let seen = false;
  for (let from = joined.indexOf('{'); from >= 0; from = joined.indexOf('{', from + 1)) {
    seen = true;
    const span = jsonSpan(joined, from);
    if (span.depth > 0) {
      truncated = true; // 可能是前面說明文字裡落單的「{」：繼續試後面的起點，都讀不出來才算截斷
      continue;
    }
    const body = joined.slice(span.start, span.end + 1);
    // 接續貼上的接縫若落在字串中間，會多出換行；JSON 字串裡本來就不能有真的換行，直接拿掉
    const fixed = dropNewlinesInStrings(body);
    for (const raw of [body, fixed, fixed.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, '$1')]) {
      try {
        const data = JSON.parse(raw);
        // 只接受像回覆本體的物件：截斷回覆裡面的小物件（例如單一學期目標）不算
        if (data && typeof data === 'object' && !Array.isArray(data) && ['goalTables', 'profile', 'checks'].some((k) => k in data)) return { ok: true, data };
      } catch (e) {
        last = e;
      }
    }
  }
  if (!seen) return { ok: false, truncated: false, message: '找不到 JSON。請確認貼上的是 AI 回覆的完整內容。' };
  if (truncated) return { ok: false, truncated: true, message: '回覆在中途被截斷了。' };
  return { ok: false, truncated: false, message: `JSON 格式有誤（${last?.message ?? '讀不出物件'}）。可以請 AI「只重新輸出完整的 JSON」。` };
}

function dropNewlinesInStrings(s) {
  let out = '';
  let inStr = false;
  let esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      else if (ch === '\n' || ch === '\r') continue;
    } else if (ch === '"') inStr = true;
    out += ch;
  }
  return out;
}

const norm = (x) => String(x ?? '').replace(/\s/g, '').replace(/[(（]/g, '（').replace(/[)）]/g, '）');
/** 只接受名稱相同（忽略空白與全半形括號），不做模糊比對，避免英語文對到國語文。 */
const findDomain = (name, domains) => domains.find((d) => norm(d.name) === norm(name));

/**
 * 把 AI 的整份回覆整理成 fill@1 的內容與提醒。
 * local：{ schoolYear, semester, student, class, domains: [{ name, teacher }] }
 * options：空白表上的現況選項；有給時把表上沒有的勾選拿掉並提醒。
 */
export function toWholeData(ai, local = {}, options) {
  const domains = local.domains ?? [];
  const tables = toGoalTables(ai, { schoolYear: local.schoolYear, semester: local.semester, student: local.student, class: local.class }).map((t, k) => {
    const d = findDomain(t.domain, domains);
    return { ...t, domain: d?.name ?? t.domain ?? `領域 ${k + 1}`, teacher: d?.teacher ?? '' };
  });
  const checks = (Array.isArray(ai?.checks) ? ai.checks : []).map(String);
  const missing = domains.filter((d) => !tables.some((t) => findDomain(t.domain, [d])));
  for (const d of missing) checks.push(`AI 沒有寫「${d.name}」的目標（或領域名稱和勾選的不同）。`);
  for (const t of tables) if (domains.length && !findDomain(t.domain, domains)) checks.push(`「${t.domain}」不是你勾選的領域，教學者沒有自動帶入。`);

  let profile = ai?.profile && typeof ai.profile === 'object' ? structuredClone(ai.profile) : null;
  if (profile && options?.items?.length) {
    const byName = new Map(options.items.map((it) => [it.name, it]));
    const items = {};
    for (const [name, raw] of Object.entries(profile.items && typeof profile.items === 'object' ? profile.items : {})) {
      const v = raw && typeof raw === 'object' ? raw : {};
      const it = byName.get(name);
      if (!it) {
        checks.push(`現況項目「${name}」不在空白表上，已略過。`);
        continue;
      }
      const keep = (list, allowed, label) =>
        (Array.isArray(list) ? list : []).filter((c) => {
          if (allowed.includes(c)) return true;
          checks.push(`「${name}」${label}的「${c}」不是表上的選項，已略過。`);
          return false;
        });
      const next = { ...v };
      if (v.check !== undefined) next.check = keep(v.check, it.description, '現況勾選');
      if (v.needsCheck !== undefined) next.needsCheck = keep(v.needsCheck, it.needs, '需求勾選');
      items[name] = next;
    }
    profile.items = items;
    for (const key of ['strengths', 'weaknesses'])
      profile[key] = (Array.isArray(profile[key]) ? profile[key] : []).filter((c) => {
        if ((options.strengths ?? []).includes(c)) return true;
        checks.push(`${key === 'strengths' ? '優勢' : '弱勢'}的「${c}」不是表上的選項，已略過。`);
        return false;
      });
  }
  return { goalTables: tables, profile, checks };
}
