// New Infiniti (public/app): clicks on real hands, and the Claude connection of github.js. Run: node tests/app.test.mjs
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const saved = { 'inf.claudekey': '"sk-ant-test"' };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: (k) => saved[k] ?? null, setItem: (k, v) => (saved[k] = v), removeItem: (k) => delete saved[k] };
globalThis.indexedDB = { open: () => ({}) };
globalThis.location = { origin: 'https://x', pathname: '/app/', hash: '' };

const { Hands } = await import('../public/app/js/hands.js');
const real = JSON.parse(readFileSync(new URL('../pc/tests/real_hands.json', import.meta.url)));
const no = () => {};
for (const [kind, want] of [['ok', true], ['curled', true], ['notClick', false], ['notMenu', false], ['point', false]]) {
  for (const lm of real[kind]) {
    let clicked = false;
    const hands = new Hands({ down: (d) => (clicked ||= d), move: no, scroll: no, info: no, sign: no });
    hands.draw = no;
    for (let t = 33; t < 200; t += 33) hands.process({ lm, left: false }, t);
    assert.equal(clicked, want, kind);
  }
}

// one tool round: text and tool input arrive in pieces, thinking goes back unchanged, the result is sent
await import('../public/app/js/github.js');
const sent = [];
const answer = (...events) => new Response(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''));
const block = (index, content_block, ...deltas) => [{ type: 'content_block_start', index, content_block }, ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index }];
const stop = (stop_reason) => ({ type: 'message_delta', delta: { stop_reason } });
globalThis.fetch = async (_url, o) => {
  sent.push(JSON.parse(o.body));
  if (sent.length > 1) return answer(...block(0, { type: 'text', text: '' }, { type: 'text_delta', text: 'Fertig.' }), stop('end_turn'));
  return answer(...block(0, { type: 'thinking', thinking: '', signature: '' }, { type: 'signature_delta', signature: 'S' }), ...block(1, { type: 'tool_use', id: 't', name: 'merken', input: {} }, { type: 'input_json_delta', partial_json: '{"a":' }, { type: 'input_json_delta', partial_json: '"ü"}' }), stop('tool_use'));
};
const sample = await window.claude.use('sample');
let got = null;
const r = await sample('Hallo', { tools: [{ name: 'merken', description: '', inputSchema: { type: 'object' }, execute: async (a) => ((got = a), 'gemerkt') }] });
assert.deepEqual(got, { a: 'ü' });
assert.equal(r.text, 'Fertig.');
assert.equal(sent[1].messages[1].content[0].signature, 'S');
assert.equal(sent[1].messages[2].content[0].content, 'gemerkt');
globalThis.fetch = async () => new Response('{}', { status: 401 });
await assert.rejects(sample('x'), (e) => /Schlüssel/.test(e.say));
globalThis.fetch = async () => answer(...block(0, { type: 'text', text: '' }, { type: 'text_delta', text: 'Halb' })); // cut off: not a finished answer
await assert.rejects(sample('x'), (e) => e.text === 'Halb');
console.log('PASS new Infiniti: hand clicks and Claude connection');
