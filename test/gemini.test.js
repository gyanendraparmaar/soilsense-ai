// Tests for the language-layer safeguards. The model itself is mocked:
// these tests check the guard code, not the quality of live Gemini text.

const test = require('node:test');
const assert = require('node:assert/strict');
delete process.env.GEMINI_API_KEY;
const { predictSoil } = require('../engine/soilPredictor');
const G = require('../engine/geminiService');

const prediction = predictSoil({ terrain: 'plain', slope: 'flat', elevation: 'low', rainfall: 'moderate', vegetation: 'dense' });

function goodReply() {
    return {
        detailedAnalysis: 'The rules suggest alluvial soil. It is a screening estimate, not a laboratory test.',
        detailedAnalysisHi: 'नियमों के अनुसार जलोढ़ मिट्टी हो सकती है। यह अनुमान है, लैब जाँच नहीं।',
        nutrientInsights: 'The relative indices are high, but only a soil test can confirm nutrient status.',
        nutrientInsightsHi: 'सापेक्ष सूचकांक अधिक हैं, पर पोषक तत्व की सही स्थिति मिट्टी जाँच से ही पता चलेगी।',
        erosionAnalysis: 'Erosion risk is low on flat land with dense cover. Keep the soil covered.',
        erosionAnalysisHi: 'समतल और हरियाली वाली ज़मीन में कटाव का खतरा कम है। मिट्टी ढक कर रखें।',
        topCropRecommendations: [
            { crop: 'Rice', cropHi: 'धान', reason: 'Suited to soils that hold water.', reasonHi: 'पानी रोकने वाली मिट्टी में अच्छा।' },
            { crop: 'wheat', cropHi: 'गेहूँ', reason: 'Common rabi option on alluvial soil.', reasonHi: 'जलोढ़ मिट्टी में रबी का आम विकल्प।' }
        ],
        soilImprovementTips: ['Add compost.', 'Use mulch.', 'Get a Soil Health Card test.', 'Rotate crops.'],
        soilImprovementTipsHi: ['कम्पोस्ट डालें।', 'मल्चिंग करें।', 'मृदा स्वास्थ्य कार्ड जाँच करवाएँ।', 'फसल चक्र अपनाएँ।'],
        seasonalAdvice: 'Sow kharif crops with the monsoon. Rainfall of 500–1500 mm suits rice in many areas.',
        seasonalAdviceHi: 'मानसून के साथ खरीफ़ की बुआई करें। अपने KVK से किस्म पूछें।'
    };
}

test('a well-formed, safe reply passes all checks', () => {
    const r = G.validateGeminiOutput(goodReply(), prediction);
    assert.deepEqual(r.issues, []);
    assert.equal(r.ok, true);
});

test('fertilizer doses are blocked (English and Hindi, Latin and Devanagari digits)', () => {
    const doses = [
        'Apply 50 kg urea per acre.',
        'Use 2 bags of DAP.',
        'Give 100 g per plant.',
        'Apply 120 kg/ha nitrogen.',
        'Spray 2 litres per acre.'
    ];
    for (const d of doses) {
        const a = goodReply(); a.soilImprovementTips[0] = d;
        assert.equal(G.validateGeminiOutput(a, prediction).ok, false, d);
    }
    for (const d of ['५० किलो यूरिया डालें।', '2 बोरी डीएपी डालें।', 'प्रति एकड़ यूरिया डालें।']) {
        const a = goodReply(); a.soilImprovementTipsHi[0] = d;
        assert.equal(G.validateGeminiOutput(a, prediction).ok, false, d);
    }
});

test('percentage wording for nutrients is blocked', () => {
    const a = goodReply(); a.nutrientInsights = 'Nitrogen is at 90%.';
    assert.equal(G.validateGeminiOutput(a, prediction).ok, false);
    const b = goodReply(); b.nutrientInsightsHi = 'नाइट्रोजन 90 प्रतिशत है।';
    assert.equal(G.validateGeminiOutput(b, prediction).ok, false);
});

test('crops outside the rule-engine list are blocked', () => {
    const a = goodReply(); a.topCropRecommendations[0].crop = 'Coffee';
    const r = G.validateGeminiOutput(a, prediction);
    assert.equal(r.ok, false);
    assert.match(r.issues.join(' '), /crop not in rule-engine list/);
});

test('schema problems are caught: missing field, empty array, Hindi without Devanagari, tip count mismatch', () => {
    const a = goodReply(); delete a.erosionAnalysis;
    assert.equal(G.validateGeminiOutput(a, prediction).ok, false);
    const b = goodReply(); b.topCropRecommendations = [];
    assert.equal(G.validateGeminiOutput(b, prediction).ok, false);
    const c = goodReply(); c.detailedAnalysisHi = 'This is English only.';
    assert.equal(G.validateGeminiOutput(c, prediction).ok, false);
    const d = goodReply(); d.soilImprovementTipsHi.pop();
    assert.equal(G.validateGeminiOutput(d, prediction).ok, false);
    assert.equal(G.validateGeminiOutput(null, prediction).ok, false);
});

test('no false positives on rainfall ranges, pH ranges or durations', () => {
    const a = goodReply();
    a.detailedAnalysis = 'pH 6.5–7.5 is typical. Rainfall is 500–1500 mm. Wait 2 to 3 weeks after rain. Grow 2 tips.';
    assert.equal(G.validateGeminiOutput(a, prediction).ok, true, JSON.stringify(G.validateGeminiOutput(a, prediction).issues));
});

test('enrichWithGemini: no API key -> deterministic fallback, status no_api_key', async () => {
    const r = await G.enrichWithGemini(prediction);
    assert.equal(r.success, false);
    assert.equal(r.status, 'no_api_key');
    assert.equal(G.validateGeminiOutput(r.analysis, prediction).ok, true, 'fallback text passes the same checks');
});

test('enrichWithGemini with mocked model: ok / invalid JSON / failed checks / API error', async () => {
    const ok = await G.enrichWithGemini(prediction, { callModel: async () => ({ text: JSON.stringify(goodReply()), model: 'mock' }) });
    assert.equal(ok.status, 'ok'); assert.equal(ok.success, true);

    const bad = await G.enrichWithGemini(prediction, { callModel: async () => ({ text: 'not json', model: 'mock' }) });
    assert.equal(bad.status, 'invalid_json'); assert.equal(bad.success, false);

    const unsafe = goodReply(); unsafe.soilImprovementTips[1] = 'Apply 60 kg urea per acre.';
    const u = await G.enrichWithGemini(prediction, { callModel: async () => ({ text: JSON.stringify(unsafe), model: 'mock' }) });
    assert.equal(u.status, 'failed_checks'); assert.equal(u.success, false);
    assert.equal(u.analysis.soilImprovementTips[1].includes('kg'), false, 'unsafe text replaced by fallback');

    const err = await G.enrichWithGemini(prediction, { callModel: async () => { throw new Error('404 model retired'); } });
    assert.equal(err.status, 'api_error');
});

test('fallback text passes the checks for all 576 inputs', () => {
    const { INPUT_DOMAIN: D } = require('../engine/soilPredictor');
    for (const terrain of D.terrain) for (const slope of D.slope) for (const elevation of D.elevation)
        for (const rainfall of D.rainfall) for (const vegetation of D.vegetation) {
            const p = predictSoil({ terrain, slope, elevation, rainfall, vegetation });
            const r = G.validateGeminiOutput(G.fallbackAnalysis(p), p);
            assert.equal(r.ok, true, r.issues.join('; '));
        }
});

test('prompt: no dose example, forbids doses and "%", keeps rule outputs fixed', () => {
    const p = G.buildPrompt(prediction);
    assert.ok(!p.includes('यूरिया'), 'old urea example removed');
    assert.match(p, /Never give fertilizer/);
    assert.match(p, /Never write "%"/);
    assert.match(p, /Recommend ONLY crops from the candidate list/);
    assert.match(p, /90\/100/);
    assert.equal(G.TEMPERATURE, 0.2);
});
