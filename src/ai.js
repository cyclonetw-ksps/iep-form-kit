// 用老師自己的金鑰，從瀏覽器直接呼叫 AI（串流）。金鑰只在呼叫時放進標頭，不存起來、不寫進記錄。
// 請求格式依各家官方文件（2026-12 查證，見 issue #26）。模型名稱老師可以自己改。

export const PROVIDERS = {
  gemini: {
    label: 'Google Gemini',
    model: 'gemini-4-hydrogen',
    cheap: 'gemini-3.5-flash-lite',
    maxTokens: 65536,
    keyHint: '到 Google AI Studio 的「Get API key」建立',
  },
  openai: {
    label: 'OpenAI（ChatGPT）',
    model: 'gpt-6.2-sol',
    cheap: 'gpt-6-luna',
    maxTokens: 32000,
    keyHint: '到 OpenAI Platform 的「API keys」建立，需要先儲值',
  },
  anthropic: {
    label: 'Anthropic Claude',
    model: 'claude-sonnet-5-5',
    cheap: 'claude-haiku-5-5',
    maxTokens: 32000,
    keyHint: '到 Claude Console 的「API keys」建立，需要先儲值',
  },
};

export const SYSTEM_PROMPT = '你是熟悉臺灣十二年國教特殊教育課程的特教老師助手。依使用者的指示草擬 IEP 內容，只回傳一個 JSON 物件，不要加說明文字或 Markdown 圍欄。';

/** attachments：[{ name, mime, base64 }]，只接受 PDF 與圖片。 */
export function buildRequest(provider, { key, model, prompt, attachments = [], maxTokens, system = SYSTEM_PROMPT }) {
  const p = PROVIDERS[provider];
  if (!p) throw new Error(`不支援的 AI 服務：${provider}`);
  const m = (model || p.model).trim();
  const max = maxTokens ?? p.maxTokens;
  const files = attachments.filter((a) => a.base64 && /^(application\/pdf|image\/(png|jpeg|webp))$/.test(a.mime));
  if (provider === 'gemini') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:streamGenerateContent?alt=sse`,
      init: {
        method: 'POST',
        // 不帶 Api-Revision：帶了跨網域預檢會被拒
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [...files.map((f) => ({ inlineData: { mimeType: f.mime, data: f.base64 } })), { text: prompt }] }],
          generationConfig: { maxOutputTokens: max, responseMimeType: 'application/json' },
        }),
      },
    };
  }
  if (provider === 'openai') {
    return {
      url: 'https://api.openai.com/v1/responses',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: m,
          stream: true,
          store: false,
          max_output_tokens: max,
          instructions: `${system} Respond in JSON.`,
          input: [
            {
              role: 'user',
              content: [
                ...files.map((f) =>
                  f.mime === 'application/pdf'
                    ? { type: 'input_file', filename: f.name, file_data: `data:${f.mime};base64,${f.base64}` }
                    : { type: 'input_image', image_url: `data:${f.mime};base64,${f.base64}` },
                ),
                { type: 'input_text', text: prompt },
              ],
            },
          ],
          text: { format: { type: 'json_object' } },
        }),
      },
    };
  }
  return {
    url: 'https://api.anthropic.com/v1/messages',
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2026-10-21',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: m,
        max_tokens: max,
        stream: true,
        system,
        messages: [
          {
            role: 'user',
            content: [
              ...files.map((f) =>
                f.mime === 'application/pdf'
                  ? { type: 'document', source: { type: 'base64', media_type: f.mime, data: f.base64 } }
                  : { type: 'image', source: { type: 'base64', media_type: f.mime, data: f.base64 } },
              ),
              { type: 'text', text: prompt },
            ],
          },
        ],
      }),
    },
  };
}

/** 把 SSE 拆成 { event, data } 一則一則交給 onEvent。 */
export async function readSse(body, onEvent) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const flush = (chunk) => {
    let event = 'message';
    const data = [];
    for (const line of chunk.split(/\r\n|\r|\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length) onEvent({ event, data: data.join('\n') });
  };
  // 事件以空行分隔；換行可能是 CRLF、LF 或 CR，而且可能被切在兩塊之間，所以在整個緩衝區上找
  const SEP = /(?:\r\n|\r(?!\n|$)|\n){2}/;
  const drain = () => {
    let m;
    while ((m = SEP.exec(buf))) {
      flush(buf.slice(0, m.index));
      buf = buf.slice(m.index + m[0].length);
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    drain();
  }
  buf += decoder.decode();
  drain();
  if (buf.trim()) flush(buf);
}

/** 依各家格式取出文字片段與結束原因。回傳 { text, stop }；stop：'end' | 'max_tokens' | 'blocked' | 'refused'。 */
export function makeCollector(provider, onText = () => {}) {
  const state = { text: '', stop: 'end', error: null };
  const add = (t) => {
    if (!t) return;
    state.text += t;
    onText(t, state.text);
  };
  const handle = ({ event, data }) => {
    if (data === '[DONE]') return;
    let j;
    try {
      j = JSON.parse(data);
    } catch {
      return;
    }
    if (provider === 'gemini') {
      if (j.error) state.error = j.error.message ?? 'Gemini 回傳錯誤';
      if (j.promptFeedback?.blockReason) state.stop = 'blocked';
      const c = j.candidates?.[0];
      for (const part of c?.content?.parts ?? []) if (!part.thought) add(part.text);
      if (c?.finishReason === 'MAX_TOKENS') state.stop = 'max_tokens';
      else if (c?.finishReason && !['STOP', 'FINISH_REASON_UNSPECIFIED'].includes(c.finishReason)) state.stop = 'blocked';
    } else if (provider === 'openai') {
      const type = j.type ?? event;
      if (type === 'response.output_text.delta') add(j.delta);
      else if (type === 'response.incomplete') state.stop = j.response?.incomplete_details?.reason === 'max_output_tokens' ? 'max_tokens' : 'blocked';
      else if (type === 'response.failed') state.error = j.response?.error?.message ?? '產生失敗';
      else if (type === 'error') state.error = j.message ?? '產生失敗';
      else if (type === 'response.refusal.delta') state.stop = 'refused';
    } else {
      const type = j.type ?? event;
      if (type === 'content_block_delta' && j.delta?.type === 'text_delta') add(j.delta.text);
      else if (type === 'message_delta') {
        const r = j.delta?.stop_reason;
        if (r === 'max_tokens') state.stop = 'max_tokens';
        else if (r === 'refusal') state.stop = 'refused';
      } else if (type === 'error') state.error = j.error?.message ?? '產生失敗';
    }
  };
  return { state, handle };
}

/** 把 HTTP 錯誤翻成老師看得懂的話。 */
export function friendlyError(provider, status, body) {
  let j = {};
  try {
    j = typeof body === 'string' ? JSON.parse(body) : body ?? {};
  } catch {
    /* 不是 JSON */
  }
  const raw = j.error?.message ?? j.message ?? '';
  const code = `${j.error?.status ?? ''} ${j.error?.code ?? ''} ${j.error?.type ?? ''} ${JSON.stringify(j.error?.details ?? '')}`;
  if (provider === 'anthropic' && /CORS requests are not allowed/i.test(raw)) return '這個 Claude 組織不允許從網頁直接呼叫（例如開了零資料保留）。請改用「複製提示詞」，或換另一個金鑰。';
  if (status === 401 || /API_KEY_INVALID|invalid_api_key|authentication_error/i.test(code)) return '金鑰不對或已失效，請重新複製金鑰。';
  if (status === 402 || /billing/i.test(code)) return '這個帳號沒有餘額，請先儲值。';
  if (status === 403) return '金鑰沒有權限使用這個服務或模型（可能是地區限制、模型權限不足，或金鑰已被停用），請確認後再試，或建立新的金鑰。';
  if (status === 404) return '找不到這個模型名稱，請檢查「模型」欄。';
  if (status === 429 || /RESOURCE_EXHAUSTED|insufficient_quota|rate_limit/i.test(code))
    return /insufficient_quota/i.test(code) ? '額度用完了，請到帳號頁面儲值或換金鑰。' : '用量達到上限（免費方案常見），請等一兩分鐘再試，或換付費金鑰。';
  if (status === 503 || status === 529 || /overloaded|UNAVAILABLE/i.test(code)) return 'AI 服務目前太忙，請等一下再試。';
  if (status === 400) return `請求被拒絕：${raw || '格式不符'}。`;
  return `AI 服務回傳錯誤（${status}）${raw ? `：${raw}` : ''}。`;
}

/**
 * 呼叫一次，串流收完整段文字。回傳 { text, stop }；失敗時丟出 Error（message 是給老師看的話）。
 * fetchImpl 可替換（測試用）。
 */
export async function generate(provider, opts, { signal, onText, fetchImpl = globalThis.fetch } = {}) {
  const { url, init } = buildRequest(provider, opts);
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new Error('連不到 AI 服務。請檢查網路，或確認學校網路沒有擋這個網站。');
  }
  if (!res.ok) throw new Error(friendlyError(provider, res.status, await res.text().catch(() => '')));
  const { state, handle } = makeCollector(provider, onText);
  await readSse(res.body, handle);
  if (state.error) throw new Error(`AI 產生到一半失敗：${state.error}`);
  if (state.stop === 'blocked') throw new Error('AI 服務擋下了這次的內容（安全過濾）。請檢查資料裡有沒有不必要的敏感內容後再試。');
  if (state.stop === 'refused') throw new Error('AI 拒絕回答這次的要求。請改用「複製提示詞」，或換一個服務。');
  return { text: state.text, stop: state.stop };
}

/** Uint8Array → base64（分段處理，避免大檔案超過參數上限）。 */
export function toBase64(bytes) {
  let s = '';
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(s);
}
