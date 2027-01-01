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
 *  - model names are configurable (GEMINI_MODELS) because Gemini models are retired over time
 */

const { GoogleGenerativeAI, SchemaType } = require('@google/generative-ai');

// Comma-separated list, tried in order. Check https://ai.google.dev/gemini-api/docs/models
// and the deprecations page before deployment; retired names fail and trigger the next one.
const DEFAULT_MODELS = ['gemini-3.6-flash', 'gemini-2.5-flash'];
const MODELS = (process.env.GEMINI_MODELS || DEFAULT_MODELS.join(','))
    .split(',').map(s => s.trim()).filter(Boolean);
const MAX_RETRIES = 3;
const TEMPERATURE = 0.2;
const REQUEST_TIMEOUT_MS = 20000;

let genAI = null;
function client() {
    if (!process.env.GEMINI_API_KEY) return null;
    if (!genAI) genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    return genAI;
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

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
3. The N/P/K numbers are relative indices, not percentages and not kg/ha. Never write "%" for them. The ONLY percentage you may write is the organic carbon range exactly as given (${oc.range} %).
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
    const re = new RegExp(`${escapeRe(lo)}\\s*(?:–|-|to|से)\\s*${escapeRe(hi)}\\s*(?:%|प्रतिशत|percent)`, 'gi');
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
// Model call with retry + model fallback chain
// ---------------------------------------------------------------------------
function withTimeout(promise, ms) {
    let t;
    return Promise.race([
        promise.finally(() => clearTimeout(t)),
        new Promise((_, reject) => { t = setTimeout(() => reject(new Error('timeout')), ms); })
    ]);
}

async function callGeminiWithRetry(prompt) {
    const ai = client();
    let lastError = null;
    for (const modelName of MODELS) {
        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            try {
                const model = ai.getGenerativeModel({
                    model: modelName,
                    generationConfig: {
                        temperature: TEMPERATURE,
                        responseMimeType: 'application/json',
                        responseSchema: RESPONSE_SCHEMA
                    }
                });
                const result = await withTimeout(model.generateContent(prompt), REQUEST_TIMEOUT_MS);
                return { text: result.response.text(), model: modelName };
            } catch (error) {
                lastError = error;
                const msg = String(error && error.message || '');
                const isRateLimit = /429|RESOURCE_EXHAUSTED|quota|rate|RetryInfo/i.test(msg);
                if (isRateLimit && attempt < MAX_RETRIES) {
                    await sleep(Math.pow(2, attempt) * 1000 + Math.random() * 1000);
                    continue;
                }
                break; // other errors (404 retired model, timeout, ...) -> next model
            }
        }
    }
    throw lastError || new Error('All Gemini models failed');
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
    const call = deps.callModel || callGeminiWithRetry;
    if (!deps.callModel && !client()) {
        return { success: false, status: 'no_api_key', model: null, issues: [], analysis: fallbackAnalysis(prediction) };
    }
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
    MODELS,
    TEMPERATURE
};
