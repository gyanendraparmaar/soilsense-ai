/**
 * Gemini Service — turns the rule-based prediction into farmer-friendly
 * English + Hindi text. The language model never decides soil class, pH,
 * nutrient index, erosion or crops: those come only from the rule engine.
 *
 * Safeguards (v1.1.0):
 *  - only validated categorical values reach the prompt (no free text => no prompt injection path)
 *  - JSON output enforced with responseMimeType + responseSchema, temperature 0.2
 *  - every model reply is checked by validateGeminiOutput(); any failure => deterministic fallback
 *  - fertilizer doses / product quantities, "%" nutrient wording and crops outside the
 *    rule-engine list are blocked
 *  - model rotation (v1.3.0, engine/geminiRouter.js): the key's usable text models are listed,
 *    Flash-Lite is tried first (a farmer is waiting), failed models are cooled down and the next
 *    model is asked at once; a slow model gets a parallel "hedge" request to the next model.
 *    A reply that fails the checks also moves on to the next model before the fallback is used.
 */

const { GoogleGenerativeAI, SchemaType } = require('@google/generative-ai');
const R = require('./geminiRouter');

const TEMPERATURE = 0.2;
// Optional: comma-separated model ids to use instead of the key's model list (models.list).
function configuredModels() {
    const v = process.env.GEMINI_MODELS;
    return v ? v.split(',').map(x => x.trim()).filter(Boolean) : null;
}
function apiKey() { return process.env.GEMINI_API_KEY || ''; }

// ---------------------------------------------------------------------------
// Output schema (also used by validateGeminiOutput)
// ---------------------------------------------------------------------------
const STRING_FIELDS = [
    'detailedAnalysis', 'detailedAnalysisHi',
    'nutrientInsights', 'nutrientInsightsHi',
    'erosionAnalysis', 'erosionAnalysisHi',
    'seasonalAdvice', 'seasonalAdviceHi'
];
const MAX_FIELD_CHARS = 900;

const RESPONSE_SCHEMA = {
    type: SchemaType.OBJECT,
    properties: {
        detailedAnalysis: { type: SchemaType.STRING },
        detailedAnalysisHi: { type: SchemaType.STRING },
        nutrientInsights: { type: SchemaType.STRING },
        nutrientInsightsHi: { type: SchemaType.STRING },
        erosionAnalysis: { type: SchemaType.STRING },
        erosionAnalysisHi: { type: SchemaType.STRING },
        topCropRecommendations: {
            type: SchemaType.ARRAY,
            items: {
                type: SchemaType.OBJECT,
                properties: {
                    crop: { type: SchemaType.STRING },
                    cropHi: { type: SchemaType.STRING },
                    reason: { type: SchemaType.STRING },
                    reasonHi: { type: SchemaType.STRING }
                },
                required: ['crop', 'cropHi', 'reason', 'reasonHi']
            }
        },
        soilImprovementTips: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
        soilImprovementTipsHi: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
        seasonalAdvice: { type: SchemaType.STRING },
        seasonalAdviceHi: { type: SchemaType.STRING }
    },
    required: [...STRING_FIELDS, 'topCropRecommendations', 'soilImprovementTips', 'soilImprovementTipsHi']
};

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------
function buildPrompt(prediction) {
    const n = prediction.nutrients;
    const oc = prediction.organicCarbon;
    return `You explain a soil SCREENING result to an Indian smallholder farmer in simple words.
The result below comes from a fixed rule engine. It is an estimate from five answers, not a laboratory soil test.

Farmer's answers:
- Terrain: ${prediction.inputSummary.terrain}
- Slope: ${prediction.inputSummary.slope}
- Elevation: ${prediction.inputSummary.elevation}
- Rainfall: ${prediction.inputSummary.rainfall}
- Vegetation cover: ${prediction.inputSummary.vegetation}

Rule-engine result (do not change any of it):
- Probable soil type: ${prediction.soilType} (${prediction.soilTypeHi})
- Characteristic pH range for this soil type: ${prediction.pH.min}–${prediction.pH.max} (${prediction.pH.label})
- Nitrogen relative index: ${n.nitrogen}/100 (${n.nitrogenLabel.en})
- Phosphorus relative index: ${n.phosphorus}/100 (${n.phosphorusLabel.en})
- Potassium relative index: ${n.potassium}/100 (${n.potassiumLabel.en})
- Organic carbon screening class: ${oc.class}, Soil Health Card range ${oc.range} % (an estimate, not a measured value)
- Erosion risk: ${prediction.erosionRisk}
- Water retention: ${prediction.waterRetention}
- Candidate crops: ${prediction.recommendedCrops.join(', ')}

STRICT RULES:
1. Do not change or contradict the soil type, pH range, index levels, organic carbon class and range, erosion risk, water retention or crop list above.
2. Recommend ONLY crops from the candidate list. Use the exact English crop names.
3. The N/P/K numbers are relative indices, not percentages and not kg/ha. Never write "%" for them. The ONLY percentage you may write is the organic carbon range exactly as given (${oc.range} %), in English and in Hindi, written "${oc.range} %" with no other number before the % sign.
4. Never give fertilizer, manure, lime, gypsum or pesticide quantities, doses, rates or numbers of bags. Never name a dose per hectare, acre or plant.
5. Advise the farmer to get a Soil Health Card laboratory test, or to contact the local Krishi Vigyan Kendra (KVK), before applying fertilizer or amendments.
6. Do not promise yields, incomes or results.
7. Hindi must be simple everyday Hindi in Devanagari script and must say the same thing as the English text.

Respond ONLY with JSON in this format:
{
  "detailedAnalysis": "3-4 sentences in English about the overall soil condition",
  "detailedAnalysisHi": "the same in simple Hindi",
  "nutrientInsights": "2-3 sentences in English explaining what the relative N/P/K levels and the organic carbon class may mean and why a soil test is needed",
  "nutrientInsightsHi": "the same in simple Hindi",
  "erosionAnalysis": "2 sentences in English on erosion risk",
  "erosionAnalysisHi": "the same in simple Hindi",
  "topCropRecommendations": [
    {"crop": "exact English name from the candidate list", "cropHi": "Hindi name", "reason": "one sentence in English", "reasonHi": "the same in simple Hindi"}
  ],
  "soilImprovementTips": ["4 short English tips without quantities"],
  "soilImprovementTipsHi": ["the same 4 tips in simple Hindi"],
  "seasonalAdvice": "2 sentences in English",
  "seasonalAdviceHi": "the same in simple Hindi"
}`;
}

// ---------------------------------------------------------------------------
// Output checks (run on every model reply)
// ---------------------------------------------------------------------------
const DIGIT = '[0-9०-९]';
// Quantity + unit, e.g. "50 kg", "2 bags", "100 g per plant", "५० किलो"
const DOSE_PATTERNS = [
    new RegExp(`${DIGIT}+(?:[.,]${DIGIT}+)?\\s*(?:-|–|to)?\\s*${DIGIT}*\\s*(?:kg|kgs|kilo|kilogram|kilograms|g|gm|gram|grams|q|qtl|quintal|quintals|tonne|tonnes|ton|tons|t|bag|bags|ml|l|litre|litres|liter|liters)\\b`, 'i'),
    new RegExp(`${DIGIT}+(?:[.,]${DIGIT}+)?\\s*(?:किलो|किग्रा|कि\\.ग्रा|ग्राम|क्विंटल|टन|बोरी|बोरियाँ|बोरियां|बैग|लीटर|मिली)`),
    /\b(?:per|\/)\s*(?:ha|hectare|acre|bigha|plant)\b/i,
    /(?:प्रति)\s*(?:हेक्टेयर|एकड़|बीघा|पौधा)/
];
// Nutrient index written as a percentage, e.g. "nitrogen 90%" / "नाइट्रोजन 90%"
const PERCENT_PATTERN = new RegExp(`${DIGIT}+\\s*(?:%|प्रतिशत|percent)`, 'i');

// The only allowed percentage is the predicted organic-carbon range, e.g. "0.5–0.75 %".
// It is removed before the percent check; any other percentage still fails.
function escapeRe(x) { return String(x).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function stripAllowedCarbonRange(text, prediction) {
    const oc = prediction && prediction.organicCarbon;
    if (!oc || !oc.range) return text;
    const [lo, hi] = oc.range.split('–');
    const unit = '(?:%|प्रतिशत|percent)';
    const re = new RegExp(`${escapeRe(lo)}\\s*${unit}?\\s*(?:–|-|to|से)\\s*${escapeRe(hi)}\\s*${unit}(?:\\s*तक)?`, 'gi');
    return text.replace(re, ' ');
}

function allText(a) {
    const parts = [];
    for (const f of STRING_FIELDS) parts.push([f, a[f]]);
    (a.topCropRecommendations || []).forEach((c, i) => {
        parts.push([`topCropRecommendations[${i}].reason`, c && c.reason]);
        parts.push([`topCropRecommendations[${i}].reasonHi`, c && c.reasonHi]);
    });
    (a.soilImprovementTips || []).forEach((t, i) => parts.push([`soilImprovementTips[${i}]`, t]));
    (a.soilImprovementTipsHi || []).forEach((t, i) => parts.push([`soilImprovementTipsHi[${i}]`, t]));
    return parts;
}

/**
 * Check a parsed model reply against the schema and the safety rules.
 * Returns { ok, issues[] }. Any issue => caller uses the deterministic fallback.
 */
function validateGeminiOutput(a, prediction) {
    const issues = [];
    if (!a || typeof a !== 'object' || Array.isArray(a)) return { ok: false, issues: ['reply is not a JSON object'] };

    for (const f of STRING_FIELDS) {
        if (typeof a[f] !== 'string' || !a[f].trim()) issues.push(`missing or empty field: ${f}`);
        else if (a[f].length > MAX_FIELD_CHARS) issues.push(`field too long: ${f}`);
    }
    for (const f of ['topCropRecommendations', 'soilImprovementTips', 'soilImprovementTipsHi']) {
        if (!Array.isArray(a[f]) || a[f].length === 0) issues.push(`missing or empty array: ${f}`);
    }
    if (Array.isArray(a.soilImprovementTips) && Array.isArray(a.soilImprovementTipsHi)
        && a.soilImprovementTips.length !== a.soilImprovementTipsHi.length) {
        issues.push('English and Hindi tip counts differ');
    }
    for (const f of ['detailedAnalysisHi', 'nutrientInsightsHi', 'erosionAnalysisHi', 'seasonalAdviceHi']) {
        if (typeof a[f] === 'string' && a[f].trim() && !/[ऀ-ॿ]/.test(a[f])) {
            issues.push(`Hindi field has no Devanagari text: ${f}`);
        }
    }

    // Crops must come from the rule engine list
    const allowed = new Set((prediction.recommendedCrops || []).map(c => c.toLowerCase()));
    (Array.isArray(a.topCropRecommendations) ? a.topCropRecommendations : []).forEach((c, i) => {
        if (!c || typeof c.crop !== 'string' || !allowed.has(c.crop.trim().toLowerCase())) {
            issues.push(`crop not in rule-engine list: topCropRecommendations[${i}] = ${c && c.crop}`);
        }
    });

    // Safety: no doses/quantities, no "%" nutrient wording
    for (const [field, text] of allText(a)) {
        if (typeof text !== 'string') continue;
        if (DOSE_PATTERNS.some(re => re.test(text))) issues.push(`dose or quantity found in ${field}`);
        if (PERCENT_PATTERN.test(stripAllowedCarbonRange(text, prediction))) issues.push(`percentage wording found in ${field}`);
    }
    return { ok: issues.length === 0, issues };
}

// ---------------------------------------------------------------------------
// Model call over the rotation (same design as the authors' Social Huub router)
// ---------------------------------------------------------------------------
const CATALOG_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 6;
const ROUTE_BUDGET_MS = 45000;      // a farmer is waiting; then the fixed text is used
const ATTEMPT_TIMEOUT_MS = 20000;
const HEDGE_AFTER_MS = 4000;
const MAX_IN_FLIGHT = 2;
const PREFERENCE = 'fast';

// Router state store. Default: memory of this process. Cloudflare passes a D1-backed store
// (functions/api/[[path]].js) so that all instances share cooldowns and counters.
function memoryStore() {
    let state = { models: {} };
    return {
        async load() { return JSON.parse(JSON.stringify(state)); },
        async update(change) { change(state); return JSON.parse(JSON.stringify(state)); }
    };
}
const defaultStore = memoryStore();

function maskKey(text, key) {
    let t = String(text || '');
    if (key && key.length >= 8) t = t.split(key).join(key.slice(0, 4) + '…');
    return t.slice(0, 300);
}

async function listModelIds(key) {
    const ids = [];
    let pageToken = '';
    for (let page = 0; page < 5; page++) {
        const url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000' + (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
        const res = await fetch(url, { headers: { 'x-goog-api-key': key } });
        if (!res.ok) throw new Error(`models.list HTTP ${res.status}`);
        const body = await res.json();
        for (const m of body.models || []) {
            if (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')) ids.push(String(m.name).replace(/^models\//, ''));
        }
        if (!body.nextPageToken) break;
        pageToken = body.nextPageToken;
    }
    return ids;
}

async function catalog(key, store, state, list = listModelIds) {
    const fixed = configuredModels();
    if (fixed) return R.candidateModels(fixed);
    if (state.catalog && Date.now() - state.catalog.at < CATALOG_TTL_MS && state.catalog.ids.length) {
        return R.candidateModels(state.catalog.ids);
    }
    let ids;
    try {
        ids = await list(key);
    } catch (err) {
        console.warn(`[gemini] models.list failed: ${maskKey(err && err.message, key)}`);
        return R.candidateModels(state.catalog && state.catalog.ids && state.catalog.ids.length ? state.catalog.ids : R.FALLBACK_MODEL_IDS);
    }
    await safeUpdate(store, s => { s.catalog = { ids, at: Date.now() }; });
    return R.candidateModels(ids);
}

async function safeUpdate(store, change) {
    try { return await store.update(s => { s.models = s.models || {}; change(s); }); }
    catch (err) { console.warn(`[gemini] router state not saved: ${err && err.message}`); return null; }
}

function modelRequest(ai, id, modelState) {
    const generationConfig = { temperature: TEMPERATURE };
    if (!(modelState && modelState.noJsonMode)) {
        generationConfig.responseMimeType = 'application/json';
        generationConfig.responseSchema = RESPONSE_SCHEMA;
    }
    return ai.getGenerativeModel({ model: id, generationConfig });
}

/**
 * Sends the prompt over the rotation. accept(text) must return the parsed, checked analysis or
 * throw an error with badOutput = true (the next model is then asked).
 * Returns { analysis, model, attempts }. Throws when every usable model failed.
 */
async function routedGenerate(prompt, accept, opts = {}) {
    const key = opts.apiKey || apiKey();
    const store = opts.store || defaultStore;
    const ai = new GoogleGenerativeAI(key);
    // Test hooks: opts.generate(id, modelState, prompt, signal) -> text; opts.listModels(key) -> ids
    const generate = opts.generate || ((id, modelState, text, signal) =>
        modelRequest(ai, id, modelState).generateContent(text, { signal }).then(r => r.response.text()));
    let state = (await store.load().catch(() => null)) || { models: {} };
    state.models = state.models || {};
    const models = await catalog(key, store, state, opts.listModels);
    if (!models.length) throw Object.assign(new Error('The Gemini key has no usable text models.'), { kind: 'fatal' });
    const estTokens = R.estimateTokens(prompt);
    const started = Date.now();
    const tried = new Set();
    const errors = [];
    const failures = [];
    const running = new Map();
    let attempts = 0;
    let lastOutputError = null;

    const startNext = async () => {
        if (attempts >= MAX_ATTEMPTS || Date.now() - started >= ROUTE_BUDGET_MS) return false;
        const skipTiers = R.overloadedTiers(failures);
        const pick = R.rankModels(models, state.models, Date.now(), { preference: PREFERENCE, estTokens })
            .find(p => !tried.has(p.id) && !running.has(p.id) && !skipTiers.has(p.tier));
        if (!pick) return false;
        attempts++;
        state = (await safeUpdate(store, s => { R.recordRequest((s.models[pick.id] = s.models[pick.id] || {}), Date.now()); })) || state;
        const modelState = state.models[pick.id];
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
        const promise = Promise.resolve()
            .then(() => generate(pick.id, modelState, prompt, controller.signal))
            .then(text => accept(text))
            .then(value => ({ id: pick.id, tier: pick.tier, ok: true, value }),
                err => ({ id: pick.id, tier: pick.tier, ok: false, err }))
            .finally(() => clearTimeout(timer));
        running.set(pick.id, { promise, controller });
        return true;
    };
    const stopAll = () => { for (const r of running.values()) r.controller.abort(); running.clear(); };

    await startNext();
    let canHedge = true;
    while (running.size) {
        let timer;
        const hedge = canHedge && running.size < MAX_IN_FLIGHT
            ? new Promise(resolve => { timer = setTimeout(() => resolve('hedge'), HEDGE_AFTER_MS); })
            : null;
        const next = await Promise.race([...[...running.values()].map(r => r.promise), ...(hedge ? [hedge] : [])]);
        clearTimeout(timer);
        if (next === 'hedge') { canHedge = await startNext(); continue; }
        running.delete(next.id);

        if (next.ok) {
            stopAll();
            const st = state.models[next.id];
            if (st && (st.strikes || st.cooldownUntil)) await safeUpdate(store, s => { R.recordSuccess((s.models[next.id] = s.models[next.id] || {}), Date.now()); });
            return { analysis: next.value, model: next.id, attempts };
        }

        const failure = R.classifyFailure(next.err);
        if (next.err && next.err.badOutput) lastOutputError = next.err;
        const message = maskKey(next.err && next.err.message, key);
        console.warn(`[gemini] ${next.id} failed (${failure.kind}): ${message.slice(0, 200)}`);
        if (failure.kind === 'auth' || failure.kind === 'fatal') {
            stopAll();
            throw Object.assign(new Error(failure.kind === 'auth' ? `Gemini rejected the API key. ${message}` : message), { kind: failure.kind });
        }
        const modelState = state.models[next.id] || {};
        const formatSwitch = failure.kind === 'no_json_mode' && !modelState.noJsonMode;
        const recorded = formatSwitch || failure.kind !== 'no_json_mode' ? failure : { kind: 'unsupported' };
        if (!formatSwitch) tried.add(next.id);
        errors.push(`${next.id}: ${recorded.kind}`);
        failures.push({ tier: next.tier, kind: recorded.kind });
        const saved = await safeUpdate(store, s => { R.recordFailure((s.models[next.id] = s.models[next.id] || {}), recorded, Date.now()); });
        state = saved || { ...state, models: { ...state.models, [next.id]: R.recordFailure({ ...modelState }, recorded, Date.now()) } };
        if (await startNext()) canHedge = true;
    }
    const soon = R.soonestFree(models, state.models, Date.now());
    const err = new Error(`All Gemini models are busy, out of free quota or gave unusable answers${errors.length ? ` (tried ${errors.join(', ')})` : ''}.` +
        (soon ? ` Next free: ${soon.id} at ${new Date(soon.at).toISOString()}.` : ''));
    err.lastOutputError = lastOutputError;
    err.failureKinds = failures.map(f => f.kind);
    throw err;
}

function parseJson(text) {
    let s = text;
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) s = m[1].trim();
    return JSON.parse(s);
}

// ---------------------------------------------------------------------------
// Deterministic bilingual fallback (no "%" wording, no doses)
// ---------------------------------------------------------------------------
function fallbackAnalysis(prediction) {
    const n = prediction.nutrients;
    const oc = prediction.organicCarbon;
    return {
        detailedAnalysis: `The rules estimate ${prediction.soilType} soil for ${prediction.inputSummary.terrain} terrain, with a characteristic pH range of ${prediction.pH.min}–${prediction.pH.max} (${prediction.pH.label.toLowerCase()}). The ${prediction.inputSummary.slope} slope and ${prediction.inputSummary.rainfall} rainfall affect nutrient loss and erosion. This is a screening estimate, not a laboratory soil test.`,
        detailedAnalysisHi: `नियमों के अनुसार आपकी ज़मीन में ${prediction.soilTypeHi} होने की संभावना है। इस मिट्टी का सामान्य pH ${prediction.pH.min}–${prediction.pH.max} (${prediction.pH.labelHi}) होता है। ढलान और बारिश का असर पोषक तत्वों और मिट्टी कटाव पर पड़ता है। यह अनुमान है, लैब जाँच नहीं।`,
        nutrientInsights: `Relative indices (0–100 scale): nitrogen ${n.nitrogen} (${n.nitrogenLabel.en}), phosphorus ${n.phosphorus} (${n.phosphorusLabel.en}), potassium ${n.potassium} (${n.potassiumLabel.en}). Organic carbon screening class: ${oc.class} (${oc.range} % on the Soil Health Card scale). These are rule-based screening estimates, not measured nutrient contents. Get a Soil Health Card test before deciding fertilizer use.`,
        nutrientInsightsHi: `सापेक्ष सूचकांक (0–100): नाइट्रोजन ${n.nitrogen} (${n.nitrogenLabel.hi}), फॉस्फोरस ${n.phosphorus} (${n.phosphorusLabel.hi}), पोटैशियम ${n.potassium} (${n.potassiumLabel.hi})। जैविक कार्बन: ${oc.classHi} (${oc.range} %, मृदा स्वास्थ्य कार्ड पैमाना)। ये नियमों से बने अनुमान हैं, मापी गई मात्रा नहीं। खाद तय करने से पहले मृदा स्वास्थ्य कार्ड जाँच करवाएँ।`,
        erosionAnalysis: `Erosion risk is ${prediction.erosionRisk.toLowerCase()} given the ${prediction.inputSummary.slope} slope, ${prediction.inputSummary.rainfall} rainfall and ${prediction.inputSummary.vegetation} vegetation cover. Keeping the soil covered reduces erosion.`,
        erosionAnalysisHi: `मिट्टी कटाव का खतरा ${prediction.erosionRiskHi} है। ढलान, बारिश और हरियाली इसे प्रभावित करते हैं। मिट्टी को ढक कर रखने से कटाव कम होता है।`,
        topCropRecommendations: prediction.recommendedCropsBilingual.slice(0, 4).map(crop => ({
            crop: crop.en,
            cropHi: crop.hi,
            reason: `A general option for ${prediction.soilType.toLowerCase()} soil. Check season and water availability locally.`,
            reasonHi: `${prediction.soilTypeHi} के लिए सामान्य विकल्प। मौसम और पानी की उपलब्धता स्थानीय स्तर पर देखें।`
        })),
        soilImprovementTips: [
            'Add compost or well-rotted farmyard manure to improve soil structure.',
            'Use mulch or cover crops to reduce erosion and keep moisture.',
            'Get a Soil Health Card laboratory test before adding fertilizer, lime or gypsum.',
            'Rotate crops, for example cereals with pulses, to maintain soil fertility.'
        ],
        soilImprovementTipsHi: [
            'मिट्टी सुधारने के लिए कम्पोस्ट या सड़ी गोबर की खाद डालें।',
            'पलवार (मल्चिंग) या ढकने वाली फसल लगाएँ — कटाव रुकेगा और नमी बनी रहेगी।',
            'खाद, चूना या जिप्सम डालने से पहले मृदा स्वास्थ्य कार्ड जाँच करवाएँ।',
            'फसल चक्र अपनाएँ, जैसे अनाज के बाद दाल वाली फसल।'
        ],
        seasonalAdvice: `Plan sowing according to the ${prediction.inputSummary.rainfall} rainfall pattern and the local crop calendar. Ask your Krishi Vigyan Kendra (KVK) for the right season and variety.`,
        seasonalAdviceHi: `बारिश और स्थानीय फसल कैलेंडर के हिसाब से बुआई की योजना बनाएँ। सही मौसम और किस्म के लिए अपने कृषि विज्ञान केंद्र (KVK) से पूछें।`
    };
}

/**
 * Returns { success, analysis, status, model, issues }
 *  status: 'ok' | 'no_api_key' | 'api_error' | 'invalid_json' | 'failed_checks'
 */
async function enrichWithGemini(prediction, deps = {}) {
    // Tests inject deps.callModel: one mocked call, no rotation.
    if (deps.callModel) return enrichWithSingleCall(prediction, deps.callModel);
    const key = deps.apiKey || apiKey();
    if (!key) {
        return { success: false, status: 'no_api_key', model: null, issues: [], analysis: fallbackAnalysis(prediction) };
    }
    const accept = text => {
        let parsed;
        try { parsed = parseJson(text); } catch (e) {
            throw Object.assign(new Error('reply is not valid JSON'), { badOutput: true, status: undefined, kindOut: 'invalid_json', issues: ['reply is not valid JSON'] });
        }
        const check = validateGeminiOutput(parsed, prediction);
        if (!check.ok) throw Object.assign(new Error('reply failed checks: ' + check.issues.join(' | ')), { badOutput: true, kindOut: 'failed_checks', issues: check.issues });
        return parsed;
    };
    try {
        const r = await routedGenerate(buildPrompt(prediction), accept, { apiKey: key, store: deps.store, generate: deps.generate, listModels: deps.listModels });
        return { success: true, status: 'ok', model: r.model, issues: [], analysis: r.analysis };
    } catch (error) {
        const out = error && error.lastOutputError;
        const kinds = (error && error.failureKinds) || [];
        const onlyOutputFailures = Boolean(out) && kinds.length > 0 && kinds.every(k => k === 'bad_output');
        const status = onlyOutputFailures ? out.kindOut : 'api_error';
        console.error('Gemini:', String(error && error.message).slice(0, 300));
        return { success: false, status, model: null, issues: out && onlyOutputFailures ? out.issues : [String(error && error.message).slice(0, 300)], analysis: fallbackAnalysis(prediction) };
    }
}

async function enrichWithSingleCall(prediction, call) {
    let reply;
    try {
        reply = await call(buildPrompt(prediction));
    } catch (error) {
        console.error('Gemini API error:', error && error.message);
        return { success: false, status: 'api_error', model: null, issues: [String(error && error.message)], analysis: fallbackAnalysis(prediction) };
    }
    let parsed;
    try {
        parsed = parseJson(reply.text);
    } catch (e) {
        return { success: false, status: 'invalid_json', model: reply.model, issues: ['reply is not valid JSON'], analysis: fallbackAnalysis(prediction) };
    }
    const check = validateGeminiOutput(parsed, prediction);
    if (!check.ok) {
        console.warn('Gemini reply rejected:', check.issues.join(' | '));
        return { success: false, status: 'failed_checks', model: reply.model, issues: check.issues, analysis: fallbackAnalysis(prediction) };
    }
    return { success: true, status: 'ok', model: reply.model, issues: [], analysis: parsed };
}

module.exports = {
    enrichWithGemini,
    validateGeminiOutput,
    buildPrompt,
    fallbackAnalysis,
    RESPONSE_SCHEMA,
    TEMPERATURE,
    routedGenerate,
    memoryStore
};
