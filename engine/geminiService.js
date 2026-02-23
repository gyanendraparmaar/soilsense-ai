/**
 * Gemini Service — Enriches rule-based predictions with AI-generated analysis
 * Bilingual output: English + Hindi for farmer-friendly results
 * Includes retry logic with exponential backoff for rate limits
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Models to try in order (fallback chain)
const MODELS = ['gemini-2.0-flash', 'gemini-1.5-flash'];
const MAX_RETRIES = 3;

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function buildPrompt(prediction) {
    return `You are SoilSense AI, an expert agricultural soil scientist who speaks to Indian farmers in simple, practical language. A farmer has described their land:

- Terrain: ${prediction.inputSummary.terrain}
- Slope: ${prediction.inputSummary.slope}
- Elevation: ${prediction.inputSummary.elevation}
- Rainfall: ${prediction.inputSummary.rainfall}
- Vegetation Cover: ${prediction.inputSummary.vegetation}

Our rule-based analysis produced:
- Soil Type: ${prediction.soilType} (${prediction.soilTypeHi})
- pH: ${prediction.pH.min}–${prediction.pH.max} (${prediction.pH.label})
- Nitrogen Level: ${prediction.nutrients.nitrogen}/100
- Phosphorus Level: ${prediction.nutrients.phosphorus}/100
- Potassium Level: ${prediction.nutrients.potassium}/100
- Erosion Risk: ${prediction.erosionRisk}
- Water Retention: ${prediction.waterRetention}
- Recommended Crops: ${prediction.recommendedCrops.join(', ')}

Based on this profile, provide a BILINGUAL (English + Hindi) analysis. The Hindi should be in simple, everyday language that a rural Indian farmer (किसान) can easily understand — avoid technical jargon in Hindi. Respond ONLY with valid JSON (no markdown), in this exact format:
{
  "detailedAnalysis": "A 3-4 sentence paragraph in English about the overall soil condition",
  "detailedAnalysisHi": "वही बात सरल हिन्दी में (3-4 वाक्य) — किसान की भाषा में",
  "nutrientInsights": "A 2-3 sentence explanation of NPK levels in English",
  "nutrientInsightsHi": "NPK के बारे में सरल हिन्दी में बताएँ — जैसे 'नाइट्रोजन कम है तो यूरिया डालें'",
  "erosionAnalysis": "A 2 sentence assessment of erosion risk in English",
  "erosionAnalysisHi": "मिट्टी कटाव के बारे में सरल हिन्दी में",
  "topCropRecommendations": [
    {"crop": "CropName", "cropHi": "फसल का हिन्दी नाम", "reason": "One sentence why in English", "reasonHi": "सरल हिन्दी में कारण"}
  ],
  "soilImprovementTips": [
    "English tip 1",
    "English tip 2",
    "English tip 3",
    "English tip 4"
  ],
  "soilImprovementTipsHi": [
    "हिन्दी में सुझाव 1 — किसान को सीधे बताएँ क्या करना है",
    "हिन्दी में सुझाव 2",
    "हिन्दी में सुझाव 3",
    "हिन्दी में सुझाव 4"
  ],
  "seasonalAdvice": "A 2 sentence seasonal planting recommendation in English",
  "seasonalAdviceHi": "मौसम के हिसाब से बुआई की सलाह, सरल हिन्दी में"
}

Keep Hindi practical, warm, and helpful — like an experienced farmer (अनुभवी किसान) giving advice to a fellow farmer.`;
}

async function callGeminiWithRetry(prompt) {
    for (const modelName of MODELS) {
        for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
            try {
                console.log(`Gemini: trying ${modelName} (attempt ${attempt}/${MAX_RETRIES})`);
                const model = genAI.getGenerativeModel({ model: modelName });
                const result = await model.generateContent(prompt);
                const responseText = result.response.text();
                console.log(`Gemini: success with ${modelName}`);
                return responseText;
            } catch (error) {
                const isRateLimit = error.message && (
                    error.message.includes('429') ||
                    error.message.includes('RESOURCE_EXHAUSTED') ||
                    error.message.includes('quota') ||
                    error.message.includes('rate') ||
                    error.message.includes('RetryInfo')
                );

                if (isRateLimit && attempt < MAX_RETRIES) {
                    const delay = Math.pow(2, attempt) * 1000 + Math.random() * 1000;
                    console.log(`Gemini: rate limited on ${modelName}, retrying in ${Math.round(delay)}ms...`);
                    await sleep(delay);
                } else if (isRateLimit && attempt === MAX_RETRIES) {
                    console.log(`Gemini: ${modelName} exhausted retries, trying next model...`);
                    break; // Try next model
                } else {
                    throw error; // Non-rate-limit error, throw immediately
                }
            }
        }
    }
    throw new Error('All Gemini models exhausted after retries');
}

async function enrichWithGemini(prediction) {
    try {
        const prompt = buildPrompt(prediction);
        const responseText = await callGeminiWithRetry(prompt);

        // Parse JSON from response — handle possible markdown wrapping
        let jsonStr = responseText;
        const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)```/);
        if (jsonMatch) {
            jsonStr = jsonMatch[1].trim();
        }

        const geminiAnalysis = JSON.parse(jsonStr);
        return { success: true, analysis: geminiAnalysis };
    } catch (error) {
        console.error('Gemini API error:', error.message);
        // Return a bilingual fallback so the app still works without Gemini
        return {
            success: false,
            analysis: {
                detailedAnalysis: `Based on the ${prediction.soilType} soil type found in ${prediction.inputSummary.terrain} terrain, your land shows ${prediction.pH.label.toLowerCase()} pH levels. The ${prediction.inputSummary.slope} slope and ${prediction.inputSummary.rainfall} rainfall patterns significantly influence nutrient availability and erosion patterns.`,
                detailedAnalysisHi: `आपकी ज़मीन में ${prediction.soilTypeHi} पाई गई है। मिट्टी ${prediction.pH.labelHi} है। ढलान और बारिश का असर पोषक तत्वों और मिट्टी कटाव पर पड़ता है।`,
                nutrientInsights: `Nitrogen is at ${prediction.nutrients.nitrogen}%, Phosphorus at ${prediction.nutrients.phosphorus}%, and Potassium at ${prediction.nutrients.potassium}%. These levels are typical for ${prediction.soilType.toLowerCase()} soil in your region.`,
                nutrientInsightsHi: `नाइट्रोजन (N) ${prediction.nutrients.nitrogen}%, फॉस्फोरस (P) ${prediction.nutrients.phosphorus}%, पोटैशियम (K) ${prediction.nutrients.potassium}% है। ये स्तर ${prediction.soilTypeHi} के लिए सामान्य हैं।`,
                erosionAnalysis: `Erosion risk is ${prediction.erosionRisk.toLowerCase()} given the ${prediction.inputSummary.slope} slope and ${prediction.inputSummary.vegetation} vegetation cover.`,
                erosionAnalysisHi: `मिट्टी कटाव का खतरा ${prediction.erosionRiskHi} है। ढलान और हरियाली इसे प्रभावित करती है।`,
                topCropRecommendations: prediction.recommendedCropsBilingual.slice(0, 4).map(crop => ({
                    crop: crop.en,
                    cropHi: crop.hi,
                    reason: `Well-suited for ${prediction.soilType.toLowerCase()} soil conditions.`,
                    reasonHi: `${prediction.soilTypeHi} में अच्छी पैदावार होती है।`
                })),
                soilImprovementTips: [
                    'Add organic compost to improve soil structure and nutrient content.',
                    'Consider mulching to reduce erosion and retain moisture.',
                    'Test soil pH periodically and amend with lime or sulfur as needed.',
                    'Implement crop rotation to maintain soil fertility.'
                ],
                soilImprovementTipsHi: [
                    'गोबर की खाद या कम्पोस्ट डालें — मिट्टी की सेहत सुधरेगी।',
                    'पलवार (मल्चिंग) करें — मिट्टी कटाव रुकेगा और नमी बनी रहेगी।',
                    'समय-समय पर मिट्टी की जाँच (soil testing) करवाएँ।',
                    'फसल बदल-बदल कर बोएँ (फसल चक्र अपनाएँ) — मिट्टी की ताकत बनी रहेगी।'
                ],
                seasonalAdvice: `Plan your sowing based on the ${prediction.inputSummary.rainfall} rainfall pattern in your area. Consider monsoon-ready crops if you experience seasonal heavy rains.`,
                seasonalAdviceHi: `अपने इलाके की बारिश के हिसाब से बुआई की योजना बनाएँ। अगर बरसात ज़्यादा होती है तो बरसाती फसलें लगाएँ।`
            }
        };
    }
}

module.exports = { enrichWithGemini };
