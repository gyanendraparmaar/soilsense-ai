/**
 * Cloudflare Pages Function: the same /api routes as routes/predict.js (Express),
 * for the Cloudflare deployment. The rule engine, language layer and checks are the
 * same modules; only the transport and the record store differ:
 *   - records (feedback, SHC) go to the D1 database bound as env.DB
 *   - secrets come from Pages environment variables (GEMINI_API_KEY, ADMIN_TOKEN)
 */
import E from '../../engine/soilPredictor.js';
import Q from '../../engine/questionFlow.js';
import G from '../../engine/geminiService.js';
import S from '../../engine/shcRatings.js';
import F from '../../engine/feedback.js';

const { predictSoil, validateAnswers, RULES_VERSION } = E;
const MAX_BODY_BYTES = 10 * 1024;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

async function readBody(request) {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return { tooLarge: true };
    try { return { body: text ? JSON.parse(text) : {} }; } catch { return { body: null }; }
}

function predictionOrNull(answers) {
    return answers && validateAnswers(answers).valid ? predictSoil(answers) : null;
}

async function storeRecord(env, kind, record) {
    if (!env.DB) return false;
    const r = F.makeRecord(kind, record);
    await env.DB.prepare('INSERT INTO records (kind, ts, data) VALUES (?1, ?2, ?3)')
        .bind(kind, r.ts, JSON.stringify(r)).run();
    return true;
}

async function readRecords(env, kind) {
    if (!env.DB) return [];
    const { results } = await env.DB.prepare('SELECT data FROM records WHERE kind = ?1 ORDER BY id').bind(kind).all();
    return results.map(row => JSON.parse(row.data));
}

function timingSafeEqual(a, b) {
    const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
    if (x.length !== y.length) return false;
    let d = 0;
    for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
    return d === 0;
}

function useEnvSettings(env) {
    // Optional fixed model list (GEMINI_MODELS); geminiService reads process.env (nodejs_compat).
    if (typeof process !== 'undefined' && process.env && env.GEMINI_MODELS) process.env.GEMINI_MODELS = env.GEMINI_MODELS;
}

// Gemini router state shared by all instances through D1 (read-modify-write; best effort:
// a lost update only means a counter is slightly off, and real 429s still set cooldowns).
const ROUTER_KEY = 'gemini_router';
function d1RouterStore(env) {
    const read = async () => {
        const row = await env.DB.prepare('SELECT value FROM app_state WHERE key = ?1').bind(ROUTER_KEY).first();
        const v = row ? JSON.parse(row.value) : {};
        return { models: v.models && typeof v.models === 'object' ? v.models : {}, catalog: v.catalog };
    };
    return {
        load: read,
        async update(change) {
            const state = await read();
            change(state);
            await env.DB.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
                .bind(ROUTER_KEY, JSON.stringify(state), new Date().toISOString()).run();
            return state;
        }
    };
}

export async function onRequest(context) {
    const { request, env, params } = context;
    const route = '/' + (Array.isArray(params.path) ? params.path.join('/') : (params.path || ''));
    const method = request.method;

    try {
        if (method === 'GET' && route === '/questions') {
            return json({ success: true, questions: Q.questions });
        }

        if (method === 'GET' && route === '/feedback-form') {
            return json({ success: true, sus: F.SUS_ITEMS, scale: F.SUS_SCALE, quiz: F.QUIZ, susNote: 'Hindi SUS wording is a draft translation, not a validated instrument.' });
        }

        if (method === 'GET' && route.startsWith('/export/')) {
            const kind = route.slice('/export/'.length);
            const token = env.ADMIN_TOKEN || '';
            const given = request.headers.get('x-admin-token') || '';
            if (!token || !timingSafeEqual(given, token)) return json({ success: false, error: 'forbidden' }, 403);
            if (!['shc', 'feedback'].includes(kind)) return json({ success: false, error: 'unknown kind' }, 404);
            return new Response(F.toCsv(await readRecords(env, kind)), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store' } });
        }

        if (method === 'POST') {
            const { body, tooLarge } = await readBody(request);
            if (tooLarge) return json({ success: false, error: 'request too large' }, 413);
            if (body === null) return json({ success: false, error: 'invalid JSON' }, 400);

            if (route === '/predict') {
                const answers = body.answers;
                const check = validateAnswers(answers);
                if (!check.valid) return json({ success: false, error: 'Invalid input', details: check.errors }, 400);
                const prediction = predictSoil(answers);
                useEnvSettings(env);
                const g = await G.enrichWithGemini(prediction, {
                    apiKey: env.GEMINI_API_KEY || '',
                    store: env.DB ? d1RouterStore(env) : undefined
                });
                return json({
                    success: true, rulesVersion: RULES_VERSION, prediction,
                    geminiAnalysis: g.analysis, geminiSuccess: g.success, geminiStatus: g.status, geminiModel: g.model
                });
            }

            if (route === '/shc') {
                const { values, answers, consent } = body;
                const rated = S.rateSoilTest(values);
                if (!rated.valid) return json({ success: false, error: 'Invalid values', details: rated.errors }, 400);
                const prediction = predictionOrNull(answers);
                const comparison = prediction ? S.compareWithEstimate(prediction, rated.ratings) : [];
                if (consent === true && prediction) {
                    await storeRecord(env, 'shc', { rulesVersion: RULES_VERSION, answers: prediction.inputSummary, soilType: prediction.soilType, values: rated.ratings, comparison });
                }
                return json({
                    success: true, ratings: rated.ratings, comparison,
                    note: {
                        en: 'These ratings come from your measured Soil Health Card values and replace the SoilSense estimates. For fertilizer doses, follow the recommendation printed on your Soil Health Card or ask your KVK.',
                        hi: 'ये रेटिंग आपके मृदा स्वास्थ्य कार्ड की मापी गई मात्रा से हैं और SoilSense के अनुमान की जगह लेती हैं। खाद की मात्रा के लिए कार्ड पर लिखी सिफ़ारिश मानें या KVK से पूछें।'
                    }
                });
            }

            if (route === '/feedback') {
                const { answers, sus, quiz, seconds, consent } = body;
                const prediction = predictionOrNull(answers);
                if (!prediction) return json({ success: false, error: 'answers missing or invalid' }, 400);
                if (consent !== true) return json({ success: false, error: 'consent required' }, 400);
                const score = F.susScore(sus);
                if (score === null) return json({ success: false, error: 'sus must be 10 integers from 1 to 5' }, 400);
                const quizResult = F.scoreQuiz(quiz, prediction);
                const secs = Number.isFinite(seconds) && seconds >= 0 && seconds < 86400 ? Math.round(seconds) : null;
                await storeRecord(env, 'feedback', { rulesVersion: RULES_VERSION, answers: prediction.inputSummary, soilType: prediction.soilType, sus, susScore: score, quiz: quizResult, secondsToComplete: secs });
                return json({ success: true, susScore: score, quiz: quizResult });
            }
        }

        return json({ success: false, error: 'not found' }, 404);
    } catch (error) {
        console.error('API error:', error && error.stack || error);
        return json({ success: false, error: 'An error occurred. Please try again.' }, 500);
    }
}
