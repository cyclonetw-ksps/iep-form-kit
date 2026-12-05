import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRequest, generate, friendlyError, toBase64, PROVIDERS } from '../src/ai.js';

const sse = (events) => events.map((e) => (e.event ? `event: ${e.event}\n` : '') + `data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('');
/** 模擬 fetch：記下請求，回傳分成小塊的 SSE。 */
function mockFetch(body, { status = 200 } = {}) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    if (status !== 200) return new Response(body, { status });
    const bytes = new TextEncoder().encode(body);
    const stream = new ReadableStream({
      start(c) {
        for (let k = 0; k < bytes.length; k += 7) c.enqueue(bytes.slice(k, k + 7)); // 故意切在多位元組字中間
        c.close();
      },
    });
    return new Response(stream, { status });
  };
  return { impl, calls };
}
const pdf = { name: '課本.pdf', mime: 'application/pdf', base64: toBase64(new TextEncoder().encode('%PDF-1.4')) };
const opts = { key: 'test-key', prompt: '請寫 JSON', attachments: [pdf, { name: 'x.docx', mime: 'application/msword', base64: 'AA==' }] };

test('Gemini：串流文字、不帶 Api-Revision、PDF 用 inlineData、略過思考片段', async () => {
  const { impl, calls } = mockFetch(
    sse([
      { data: { candidates: [{ content: { parts: [{ text: '想一下', thought: true }] } }] } },
      { data: { candidates: [{ content: { parts: [{ text: '{"checks":["中' }] } }] } },
      { data: { candidates: [{ content: { parts: [{ text: '文"]}' }] }, finishReason: 'STOP' }] } },
    ]),
  );
  const seen = [];
  const r = await generate('gemini', opts, { fetchImpl: impl, onText: (t) => seen.push(t) });
  assert.equal(r.text, '{"checks":["中文"]}');
  assert.equal(r.stop, 'end');
  assert.equal(seen.length, 2);
  const c = calls[0];
  assert.match(c.url, /models\/gemini-4-hydrogen:streamGenerateContent\?alt=sse$/);
  assert.equal(c.init.headers['x-goog-api-key'], 'test-key');
  assert.ok(!Object.keys(c.init.headers).some((h) => /api-revision/i.test(h)));
  assert.equal(c.body.contents[0].parts.length, 2); // docx 不送
  assert.equal(c.body.contents[0].parts[0].inlineData.mimeType, 'application/pdf');
  assert.equal(c.body.generationConfig.responseMimeType, 'application/json');
});

test('Gemini：MAX_TOKENS 回報截斷、SAFETY 丟錯', async () => {
  let { impl } = mockFetch(sse([{ data: { candidates: [{ content: { parts: [{ text: '{"a":' }] }, finishReason: 'MAX_TOKENS' }] } }]));
  assert.equal((await generate('gemini', opts, { fetchImpl: impl })).stop, 'max_tokens');
  ({ impl } = mockFetch(sse([{ data: { candidates: [{ finishReason: 'SAFETY' }] } }])));
  await assert.rejects(generate('gemini', opts, { fetchImpl: impl }), /安全過濾/);
});

test('OpenAI：Responses API 串流、store:false、json_object、PDF 用 input_file', async () => {
  const { impl, calls } = mockFetch(
    sse([
      { event: 'response.created', data: { type: 'response.created' } },
      { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', delta: '{"checks":' } },
      { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', delta: '[]}' } },
      { event: 'response.completed', data: { type: 'response.completed' } },
    ]),
  );
  const r = await generate('openai', { ...opts, model: 'gpt-6-luna' }, { fetchImpl: impl });
  assert.equal(r.text, '{"checks":[]}');
  const b = calls[0].body;
  assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-key');
  assert.equal(b.model, 'gpt-6-luna');
  assert.equal(b.store, false);
  assert.equal(b.text.format.type, 'json_object');
  assert.match(b.instructions, /JSON/);
  assert.equal(b.input[0].content[0].type, 'input_file');
  const cut = mockFetch(sse([{ data: { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } } }]));
  assert.equal((await generate('openai', opts, { fetchImpl: cut.impl })).stop, 'max_tokens');
});

test('Claude：瀏覽器直連標頭、document 區塊、略過 thinking、max_tokens 截斷、串流錯誤', async () => {
  const { impl, calls } = mockFetch(
    sse([
      { event: 'message_start', data: { type: 'message_start' } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '嗯' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: '{"checks":[]}' } } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ]),
  );
  const r = await generate('anthropic', opts, { fetchImpl: impl });
  assert.equal(r.text, '{"checks":[]}');
  const h = calls[0].init.headers;
  assert.equal(h['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(h['x-api-key'], 'test-key');
  assert.ok(!('temperature' in calls[0].body));
  assert.equal(calls[0].body.messages[0].content[0].type, 'document');
  const cut = mockFetch(sse([{ data: { type: 'message_delta', delta: { stop_reason: 'max_tokens' } } }]));
  assert.equal((await generate('anthropic', opts, { fetchImpl: cut.impl })).stop, 'max_tokens');
  const bad = mockFetch(sse([{ event: 'error', data: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } }]));
  await assert.rejects(generate('anthropic', opts, { fetchImpl: bad.impl }), /Overloaded/);
});

test('HTTP 錯誤翻成老師看得懂的話', async () => {
  const cases = [
    ['gemini', 400, { error: { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, /金鑰不對/],
    ['openai', 401, { error: { code: 'invalid_api_key' } }, /金鑰不對/],
    ['openai', 429, { error: { code: 'insufficient_quota' } }, /額度用完/],
    ['gemini', 429, { error: { status: 'RESOURCE_EXHAUSTED' } }, /用量達到上限/],
    ['anthropic', 401, { type: 'error', error: { type: 'authentication_error', message: 'CORS requests are not allowed for this Organization' } }, /不允許從網頁直接呼叫/],
    ['anthropic', 529, { type: 'error', error: { type: 'overloaded_error' } }, /太忙/],
    ['gemini', 404, {}, /模型名稱/],
  ];
  for (const [p, status, body, re] of cases) assert.match(friendlyError(p, status, JSON.stringify(body)), re, `${p} ${status}`);
  const { impl } = mockFetch(JSON.stringify({ error: { code: 'invalid_api_key' } }), { status: 401 });
  await assert.rejects(generate('openai', opts, { fetchImpl: impl }), /金鑰不對/);
  await assert.rejects(generate('openai', opts, { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), /連不到 AI 服務/);
});

test('三家都有預設與便宜模型', () => {
  for (const p of Object.values(PROVIDERS)) assert.ok(p.model && p.cheap && p.maxTokens >= 16000);
  assert.equal(toBase64(new TextEncoder().encode('ab')), 'YWI=');
});

test('SSE：CRLF 換行、CRLF 被切在兩塊之間，事件不會被拆開', async () => {
  const { readSse } = await import('../src/ai.js');
  const text = 'event: content_block_delta\r\ndata: {"a":1}\r\n\r\nevent: message_stop\r\ndata: {"b":2}\r\n\r\n';
  for (let cut = 1; cut < text.length; cut += 1) {
    const bytes = new TextEncoder().encode(text);
    const stream = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close(); } });
    const got = [];
    await readSse(stream, (e) => got.push(e));
    assert.deepEqual(got, [{ event: 'content_block_delta', data: '{"a":1}' }, { event: 'message_stop', data: '{"b":2}' }], `切在 ${cut}`);
  }
});
