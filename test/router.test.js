// Tests for the Gemini model rotation (engine/geminiRouter.js) and the request loop
// (routedGenerate in engine/geminiService.js). No network: model calls are injected.

const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../engine/geminiRouter');
const G = require('../engine/geminiService');
const { predictSoil } = require('../engine/soilPredictor');

const IDS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite',
    'gemma-4-27b-it', 'gemma-3-12b-it', 'gemini-3.5-pro', 'gemini-2.5-flash', 'gemini-3.8-flash-tts',
    'text-embedding-004', 'gemini-flash-latest', 'gemma-4-4b-it'];

test('router: only usable text models are candidates', () => {
    const ids = R.candidateModels(IDS).map(p => p.id).sort();
    assert.deepEqual(ids, ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemma-4-27b-it']);
});

test('router: "fast" order tries Flash-Lite, then Flash, then Gemma; least-used first', () => {
    const models = R.candidateModels(IDS);
    const now = Date.UTC(2027, 0, 1, 12);
    const order = R.rankModels(models, {}, now, { preference: 'fast', estTokens: 1000, random: () => 0 }).map(p => p.tier);
    assert.deepEqual(order, [2, 2, 1, 1, 3]);
    const states = { 'gemini-3.5-flash-lite': R.recordRequest({}, now) };
    const first = R.rankModels(models, states, now, { preference: 'fast', estTokens: 1000, random: () => 0 })[0];
    assert.equal(first.id, 'gemini-3.1-flash-lite', 'the less used Flash-Lite goes first');
});

test('router: cooldowns and quota limits remove a model', () => {
    const models = R.candidateModels(['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
    const now = Date.UTC(2027, 0, 1, 12);
    const s = R.recordFailure({}, { kind: 'overloaded' }, now);
    assert.ok(s.cooldownUntil > now);
    let ranked = R.rankModels(models, { 'gemini-3.5-flash-lite': s }, now, { preference: 'fast', estTokens: 10 });
    assert.deepEqual(ranked.map(p => p.id), ['gemini-3.8-flash']);
    const full = { day: R.pacificDay(now), n: 20 };
    ranked = R.rankModels(models, { 'gemini-3.8-flash': full }, now, { preference: 'fast', estTokens: 10 });
    assert.deepEqual(ranked.map(p => p.id), ['gemini-3.5-flash-lite']);
});

test('router: failures are classified; per-day 429 cools down to Pacific midnight', () => {
    assert.equal(R.classifyFailure({ status: 429, message: 'quota PerDay exceeded' }).kind, 'rate_day');
    assert.equal(R.classifyFailure({ status: 429, message: 'Please retry in 12.5s' }).retryAfterMs, 12500);
    assert.equal(R.classifyFailure({ status: 503, message: 'high demand' }).kind, 'overloaded');
    assert.equal(R.classifyFailure({ status: 404, message: 'not found' }).kind, 'unsupported');
    assert.equal(R.classifyFailure({ status: 400, message: 'JSON mode is not enabled for this model' }).kind, 'no_json_mode');
    assert.equal(R.classifyFailure({ status: 403, message: 'API key not valid' }).kind, 'auth');
    assert.equal(R.classifyFailure(new Error('[GoogleGenerativeAI Error]: ... [503 Service Unavailable] overloaded')).kind, 'overloaded');
    const now = Date.UTC(2027, 0, 1, 12);
    const s = R.recordFailure({}, { kind: 'rate_day' }, now);
    assert.equal(s.cooldownUntil, R.nextPacificMidnight(now));
    assert.notEqual(R.pacificDay(s.cooldownUntil), R.pacificDay(now));
});

test('router: 503 requests are refunded (do not use the daily quota)', () => {
    const now = Date.UTC(2027, 0, 1, 12);
    const s = R.recordRequest({}, now);
    assert.equal(s.n, 1);
    R.recordFailure(s, { kind: 'overloaded' }, now);
    assert.equal(s.n, 0);
});

const P = predictSoil({ terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' });
const good = () => JSON.stringify(G.fallbackAnalysis(P));
const err = (status, message) => Object.assign(new Error(message), { status });

test('loop: overloaded model -> next model answers; state records the cooldown', async () => {
    const store = G.memoryStore();
    const calls = [];
    const r = await G.enrichWithGemini(P, {
        apiKey: 'test-key-12345678', store,
        listModels: async () => ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'],
        generate: async id => { calls.push(id); if (calls.length === 1) throw err(503, 'overloaded'); return good(); }
    });
    assert.equal(r.status, 'ok');
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0], calls[1]);
    assert.equal(r.model, calls[1]);
    const st = await store.load();
    assert.ok(st.models[calls[0]].cooldownUntil > Date.now());
    assert.ok(st.catalog.ids.length === 3, 'catalog cached');
});

test('loop: a reply that fails the checks moves to the next model', async () => {
    const calls = [];
    const unsafe = { ...G.fallbackAnalysis(P), nutrientInsights: 'Apply 50 kg urea per hectare.' };
    const r = await G.enrichWithGemini(P, {
        apiKey: 'test-key-12345678', store: G.memoryStore(),
        listModels: async () => ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
        generate: async id => { calls.push(id); return calls.length === 1 ? JSON.stringify(unsafe) : good(); }
    });
    assert.equal(r.status, 'ok');
    assert.equal(calls.length, 2);
});

test('loop: every model gives unsafe text -> failed_checks and the fixed fallback', async () => {
    const unsafe = { ...G.fallbackAnalysis(P), nutrientInsights: 'Nitrogen is 90%.' };
    const r = await G.enrichWithGemini(P, {
        apiKey: 'test-key-12345678', store: G.memoryStore(),
        listModels: async () => ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
        generate: async () => JSON.stringify(unsafe)
    });
    assert.equal(r.status, 'failed_checks');
    assert.deepEqual(r.analysis, G.fallbackAnalysis(P));
});

test('loop: bad key stops at once (no other models tried) and falls back', async () => {
    let n = 0;
    const r = await G.enrichWithGemini(P, {
        apiKey: 'test-key-12345678', store: G.memoryStore(),
        listModels: async () => ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
        generate: async () => { n++; throw err(403, 'API key not valid'); }
    });
    assert.equal(r.status, 'api_error');
    assert.equal(n, 1);
});

test('loop: a slow model gets a hedge request; the first good answer wins', async () => {
    const calls = [];
    const t0 = Date.now();
    const r = await G.enrichWithGemini(P, {
        apiKey: 'test-key-12345678', store: G.memoryStore(),
        listModels: async () => ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
        generate: (id, s, prompt, signal) => {
            calls.push(id);
            if (calls.length === 1) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
            return Promise.resolve(good());
        }
    });
    assert.equal(r.status, 'ok');
    assert.equal(calls.length, 2);
    assert.equal(r.model, calls[1]);
    assert.ok(Date.now() - t0 < 10000);
});
