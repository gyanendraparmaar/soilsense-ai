/**
 * Question Flow — defines the conversational sequence for SoilSense AI
 * Bilingual: English + Hindi (हिन्दी)
 */

const questions = [
    {
        id: 'terrain',
        text: "Hello! I'm SoilSense AI 🌱 Let's analyze your land's soil conditions. First, what type of terrain is your land?",
        textHi: "नमस्ते! मैं SoilSense AI हूँ 🌱 आइए आपकी ज़मीन की मिट्टी की स्थिति जानें। पहले बताइए, आपकी ज़मीन कैसी है?",
        options: [
            { label: '🏔️ Hilly', labelHi: '🏔️ पहाड़ी', value: 'hilly' },
            { label: '🌾 Plain', labelHi: '🌾 मैदानी', value: 'plain' },
            { label: '🏜️ Plateau', labelHi: '🏜️ पठार', value: 'plateau' },
            { label: '🌊 Coastal', labelHi: '🌊 समुद्र तटीय', value: 'coastal' }
        ]
    },
    {
        id: 'slope',
        text: "Got it! What is the approximate slope of your land?",
        textHi: "अच्छा! आपकी ज़मीन की ढलान कितनी है?",
        options: [
            { label: '➡️ Flat (0–5°)', labelHi: '➡️ समतल (0–5°)', value: 'flat' },
            { label: '📐 Gentle (5–15°)', labelHi: '📐 हल्की ढलान (5–15°)', value: 'gentle' },
            { label: '⛰️ Moderate (15–30°)', labelHi: '⛰️ मध्यम ढलान (15–30°)', value: 'moderate' },
            { label: '🧗 Steep (30°+)', labelHi: '🧗 तेज़ ढलान (30°+)', value: 'steep' }
        ]
    },
    {
        id: 'elevation',
        text: "What is the elevation of your land?",
        textHi: "आपकी ज़मीन कितनी ऊँचाई पर है?",
        options: [
            { label: '🏖️ Low (< 500m)', labelHi: '🏖️ नीची (500 मीटर से कम)', value: 'low' },
            { label: '🏡 Mid (500–1500m)', labelHi: '🏡 बीच की (500–1500 मीटर)', value: 'mid' },
            { label: '🏔️ High (> 1500m)', labelHi: '🏔️ ऊँची (1500 मीटर से ज़्यादा)', value: 'high' }
        ]
    },
    {
        id: 'rainfall',
        text: "How much annual rainfall does your area typically receive?",
        textHi: "आपके इलाके में साल भर में कितनी बारिश होती है?",
        options: [
            { label: '☀️ Low (< 500mm/yr)', labelHi: '☀️ कम बारिश (500 मिमी से कम)', value: 'low' },
            { label: '🌤️ Moderate (500–1500mm/yr)', labelHi: '🌤️ सामान्य बारिश (500–1500 मिमी)', value: 'moderate' },
            { label: '🌧️ High (> 1500mm/yr)', labelHi: '🌧️ ज़्यादा बारिश (1500 मिमी से ज़्यादा)', value: 'high' }
        ]
    },
    {
        id: 'vegetation',
        text: "Finally, what is the current vegetation cover on your land?",
        textHi: "आखिर में बताइए, आपकी ज़मीन पर कितनी हरियाली है?",
        options: [
            { label: '🏜️ Bare', labelHi: '🏜️ खाली ज़मीन', value: 'bare' },
            { label: '🌵 Sparse', labelHi: '🌵 थोड़ी-बहुत हरियाली', value: 'sparse' },
            { label: '🌿 Moderate', labelHi: '🌿 ठीक-ठाक हरियाली', value: 'moderate' },
            { label: '🌳 Dense', labelHi: '🌳 घनी हरियाली', value: 'dense' }
        ]
    }
];

module.exports = { questions };
