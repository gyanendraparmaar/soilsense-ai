/**
 * API Routes — /api/questions and /api/predict
 */

const express = require('express');
const router = express.Router();
const { questions } = require('../engine/questionFlow');
const { predictSoil } = require('../engine/soilPredictor');
const { enrichWithGemini } = require('../engine/geminiService');

// GET /api/questions — returns the question flow
router.get('/questions', (req, res) => {
    res.json({ success: true, questions });
});

// POST /api/predict — accepts answers, returns prediction + Gemini analysis
router.post('/predict', async (req, res) => {
    try {
        const { answers } = req.body;

        // Validate required fields
        const requiredFields = ['terrain', 'slope', 'elevation', 'rainfall', 'vegetation'];
        const missing = requiredFields.filter(f => !answers || !answers[f]);

        if (missing.length > 0) {
            return res.status(400).json({
                success: false,
                error: `Missing required fields: ${missing.join(', ')}`
            });
        }

        // Step 1: Rule-based prediction
        const prediction = predictSoil(answers);

        // Step 2: Enrich with Gemini AI
        const geminiResult = await enrichWithGemini(prediction);

        res.json({
            success: true,
            prediction,
            geminiAnalysis: geminiResult.analysis,
            geminiSuccess: geminiResult.success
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
