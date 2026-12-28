/**
 * API Routes — /api/questions and /api/predict
 */

const express = require('express');
const router = express.Router();
const { questions } = require('../engine/questionFlow');
const { predictSoil, validateAnswers, RULES_VERSION } = require('../engine/soilPredictor');
const { enrichWithGemini } = require('../engine/geminiService');
const { rateSoilTest, compareWithEstimate } = require('../engine/shcRatings');
const F = require('../engine/feedback');
const crypto = require('crypto');

function predictionOrNull(answers) {
    return answers && validateAnswers(answers).valid ? predictSoil(answers) : null;
}

// GET /api/questions — returns the question flow
router.get('/questions', (req, res) => {
    res.json({ success: true, questions });
});

// POST /api/predict — accepts answers, returns prediction + checked AI analysis
router.post('/predict', async (req, res) => {
    try {
        const answers = req.body && req.body.answers;

        // Validate: every field present and inside the allowed categories
        const check = validateAnswers(answers);
        if (!check.valid) {
            return res.status(400).json({ success: false, error: 'Invalid input', details: check.errors });
        }

        // Step 1: Rule-based prediction (deterministic)
        const prediction = predictSoil(answers);

        // Step 2: Language layer (Gemini) with output checks; falls back to fixed text
        const g = await enrichWithGemini(prediction);

        res.json({
            success: true,
            rulesVersion: RULES_VERSION,
            prediction,
            geminiAnalysis: g.analysis,
            geminiSuccess: g.success,
            geminiStatus: g.status,
            geminiModel: g.model
        });
    } catch (error) {
        console.error('Prediction error:', error);
        res.status(500).json({
            success: false,
            error: 'An error occurred during prediction. Please try again.'
        });
    }
});

// POST /api/shc — interpret values typed from a Soil Health Card (measured values win over estimates)
// body: { values: { ph, ec_ds_m, oc_pct, n_kg_ha, p_kg_ha, k_kg_ha }, answers?, consent? }
router.post('/shc', (req, res) => {
    const { values, answers, consent } = req.body || {};
    const rated = rateSoilTest(values);
    if (!rated.valid) return res.status(400).json({ success: false, error: 'Invalid values', details: rated.errors });
    const prediction = predictionOrNull(answers);
    const comparison = prediction ? compareWithEstimate(prediction, rated.ratings) : [];
    if (consent === true && prediction) {
        F.appendRecord('shc', { rulesVersion: RULES_VERSION, answers: prediction.inputSummary, soilType: prediction.soilType, values: rated.ratings, comparison });
    }
    res.json({
        success: true,
        ratings: rated.ratings,
        comparison,
        note: {
            en: 'These ratings come from your measured Soil Health Card values and replace the SoilSense estimates. For fertilizer doses, follow the recommendation printed on your Soil Health Card or ask your KVK.',
            hi: 'ये रेटिंग आपके मृदा स्वास्थ्य कार्ड की मापी गई मात्रा से हैं और SoilSense के अनुमान की जगह लेती हैं। खाद की मात्रा के लिए कार्ड पर लिखी सिफ़ारिश मानें या KVK से पूछें।'
        }
    });
});

// GET /api/feedback-form — SUS items and quiz
router.get('/feedback-form', (req, res) => {
    res.json({ success: true, sus: F.SUS_ITEMS, scale: F.SUS_SCALE, quiz: F.QUIZ, susNote: 'Hindi SUS wording is a draft translation, not a validated instrument.' });
});

// POST /api/feedback — body: { answers, sus: [10 x 1-5], quiz: { q1..q5 }, seconds?, consent: true }
router.post('/feedback', (req, res) => {
    const { answers, sus, quiz, seconds, consent } = req.body || {};
    const prediction = predictionOrNull(answers);
    if (!prediction) return res.status(400).json({ success: false, error: 'answers missing or invalid' });
    if (consent !== true) return res.status(400).json({ success: false, error: 'consent required' });
    const score = F.susScore(sus);
    if (score === null) return res.status(400).json({ success: false, error: 'sus must be 10 integers from 1 to 5' });
    const quizResult = F.scoreQuiz(quiz, prediction);
    const secs = Number.isFinite(seconds) && seconds >= 0 && seconds < 86400 ? Math.round(seconds) : null;
    F.appendRecord('feedback', { rulesVersion: RULES_VERSION, answers: prediction.inputSummary, soilType: prediction.soilType, sus, susScore: score, quiz: quizResult, secondsToComplete: secs });
    res.json({ success: true, susScore: score, quiz: quizResult });
});

// GET /api/export/:kind — CSV export for researchers; needs header x-admin-token = ADMIN_TOKEN
router.get('/export/:kind', (req, res) => {
    const token = process.env.ADMIN_TOKEN;
    const given = String(req.get('x-admin-token') || '');
    const a = Buffer.from(given), b = Buffer.from(token || '');
    const ok = Boolean(token) && a.length === b.length && crypto.timingSafeEqual(a, b);
    if (!ok) return res.status(403).json({ success: false, error: 'forbidden' });
    if (!['shc', 'feedback'].includes(req.params.kind)) return res.status(404).json({ success: false, error: 'unknown kind' });
    res.type('text/csv').send(F.toCsv(F.readRecords(req.params.kind)));
});

module.exports = router;
