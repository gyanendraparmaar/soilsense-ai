/**
 * API Routes — /api/questions and /api/predict
 */

const express = require('express');
const router = express.Router();
const { questions } = require('../engine/questionFlow');
const { predictSoil, validateAnswers, RULES_VERSION } = require('../engine/soilPredictor');
const { enrichWithGemini } = require('../engine/geminiService');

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

module.exports = router;
