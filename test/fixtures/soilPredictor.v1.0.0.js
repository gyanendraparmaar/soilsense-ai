/**
 * Soil Predictor — Rule-based prediction engine
 * Maps terrain + slope + elevation + rainfall + vegetation → soil conditions
 * Bilingual: English + Hindi (हिन्दी)
 */

function predictSoil(answers) {
    const { terrain, slope, elevation, rainfall, vegetation } = answers;

    // --- Determine Soil Type ---
    let soilType = 'Loamy';
    let soilTypeHi = 'दोमट मिट्टी';
    let soilDescription = '';
    let soilDescriptionHi = '';

    if (terrain === 'coastal') {
        soilType = 'Sandy';
        soilTypeHi = 'रेतीली मिट्टी';
        soilDescription = 'Sandy soil commonly found in coastal regions, with good drainage but low nutrient retention.';
        soilDescriptionHi = 'समुद्र तटीय इलाकों में पाई जाने वाली रेतीली मिट्टी। पानी अच्छे से निकल जाता है, लेकिन खाद-पोषण कम टिकता है।';
    } else if (terrain === 'plain' && rainfall === 'high') {
        soilType = 'Alluvial';
        soilTypeHi = 'जलोढ़ मिट्टी';
        soilDescription = 'Rich alluvial soil formed by river deposits, excellent for agriculture.';
        soilDescriptionHi = 'नदियों द्वारा लाई गई उपजाऊ जलोढ़ मिट्टी। खेती के लिए बहुत अच्छी है।';
    } else if (terrain === 'plain' && rainfall === 'low') {
        soilType = 'Arid / Desert';
        soilTypeHi = 'शुष्क / रेगिस्तानी मिट्टी';
        soilDescription = 'Dry, sandy soil with low organic matter. Requires irrigation and soil amendments.';
        soilDescriptionHi = 'सूखी रेतीली मिट्टी जिसमें जैविक तत्व कम हैं। सिंचाई और खाद डालना ज़रूरी है।';
    } else if (terrain === 'plateau' && rainfall === 'moderate') {
        soilType = 'Black (Regur)';
        soilTypeHi = 'काली मिट्टी (रेगुर)';
        soilDescription = 'Black cotton soil rich in clay, excellent moisture retention, ideal for cotton and soybean.';
        soilDescriptionHi = 'काली मिट्टी जो चिकनी और नमी रोकने में बहुत अच्छी है। कपास और सोयाबीन के लिए बढ़िया।';
    } else if (terrain === 'plateau' && rainfall === 'low') {
        soilType = 'Red Soil';
        soilTypeHi = 'लाल मिट्टी';
        soilDescription = 'Iron-rich red soil, moderately fertile, needs organic matter supplementation.';
        soilDescriptionHi = 'लोहे से भरपूर लाल मिट्टी। ठीक-ठाक उपजाऊ है, लेकिन गोबर की खाद डालनी चाहिए।';
    } else if (terrain === 'hilly' && elevation === 'high') {
        soilType = 'Mountain / Podzol';
        soilTypeHi = 'पहाड़ी मिट्टी';
        soilDescription = 'Acidic mountain soil with high organic content but leached nutrients.';
        soilDescriptionHi = 'पहाड़ों की तेज़ाबी मिट्टी। जैविक तत्व ज़्यादा हैं, लेकिन पोषक तत्व पानी से बह जाते हैं।';
    } else if (terrain === 'hilly' && elevation === 'mid') {
        soilType = 'Laterite';
        soilTypeHi = 'लैटेराइट मिट्टी';
        soilDescription = 'Leached laterite soil, rich in iron/aluminum oxides, requires heavy fertilization.';
        soilDescriptionHi = 'लैटेराइट मिट्टी जिसमें लोहा/एल्युमीनियम ज़्यादा है। अच्छी खाद डालनी ज़रूरी है।';
    } else if (terrain === 'hilly' && elevation === 'low') {
        soilType = 'Red Loamy';
        soilTypeHi = 'लाल दोमट मिट्टी';
        soilDescription = 'Red loamy soil found in low hills, moderate fertility with good drainage.';
        soilDescriptionHi = 'छोटी पहाड़ियों की लाल दोमट मिट्टी। ठीक-ठाक उपजाऊ है और पानी अच्छे से निकलता है।';
    } else if (terrain === 'plain') {
        soilType = 'Alluvial';
        soilTypeHi = 'जलोढ़ मिट्टी';
        soilDescription = 'Fertile alluvial soil, well-suited for a wide range of crops.';
        soilDescriptionHi = 'उपजाऊ जलोढ़ मिट्टी, कई तरह की फसलों के लिए अच्छी है।';
    } else if (terrain === 'plateau') {
        soilType = 'Black (Regur)';
        soilTypeHi = 'काली मिट्टी (रेगुर)';
        soilDescription = 'Clayey black soil with good water-holding capacity.';
        soilDescriptionHi = 'चिकनी काली मिट्टी जो पानी अच्छे से रोकती है।';
    } else {
        soilType = 'Loamy';
        soilTypeHi = 'दोमट मिट्टी';
        soilDescription = 'Well-balanced loamy soil with a mix of sand, silt, and clay.';
        soilDescriptionHi = 'रेत, गाद और चिकनी मिट्टी का अच्छा मिश्रण — संतुलित दोमट मिट्टी।';
    }

    // --- pH Range ---
    let pH = { min: 6.0, max: 7.0, label: 'Neutral', labelHi: 'सामान्य (न तेज़ाबी, न क्षारीय)' };
    if (soilType === 'Mountain / Podzol') {
        pH = { min: 4.5, max: 5.5, label: 'Strongly Acidic', labelHi: 'बहुत तेज़ाबी' };
    } else if (soilType === 'Laterite') {
        pH = { min: 5.0, max: 6.0, label: 'Acidic', labelHi: 'तेज़ाबी' };
    } else if (soilType === 'Sandy' || soilType === 'Arid / Desert') {
        pH = { min: 7.0, max: 8.5, label: 'Alkaline', labelHi: 'क्षारीय (खारी)' };
    } else if (soilType === 'Black (Regur)') {
        pH = { min: 7.0, max: 8.0, label: 'Slightly Alkaline', labelHi: 'हल्की क्षारीय' };
    } else if (soilType === 'Alluvial') {
        pH = { min: 6.5, max: 7.5, label: 'Neutral to Slightly Alkaline', labelHi: 'सामान्य से हल्की क्षारीय' };
    } else if (soilType === 'Red Soil' || soilType === 'Red Loamy') {
        pH = { min: 5.5, max: 6.5, label: 'Slightly Acidic', labelHi: 'हल्की तेज़ाबी' };
    }

    // --- Nutrient Levels (N, P, K as 0-100 scale) ---
    let nitrogen = 50, phosphorus = 50, potassium = 50;

    // Terrain effects
    if (terrain === 'plain') { nitrogen += 15; phosphorus += 10; potassium += 10; }
    if (terrain === 'hilly') { nitrogen -= 15; phosphorus -= 10; }
    if (terrain === 'coastal') { nitrogen -= 10; phosphorus -= 15; potassium += 5; }
    if (terrain === 'plateau') { potassium += 10; }

    // Slope effects — steeper = more nutrient loss
    if (slope === 'steep') { nitrogen -= 20; phosphorus -= 15; potassium -= 10; }
    if (slope === 'moderate') { nitrogen -= 10; phosphorus -= 8; potassium -= 5; }
    if (slope === 'gentle') { nitrogen -= 3; phosphorus -= 2; }

    // Rainfall effects
    if (rainfall === 'high') { nitrogen -= 10; potassium -= 5; } // leaching
    if (rainfall === 'low') { phosphorus += 5; } // less leaching but less decomposition
    if (rainfall === 'moderate') { nitrogen += 5; phosphorus += 5; potassium += 5; }

    // Vegetation effects
    if (vegetation === 'dense') { nitrogen += 15; phosphorus += 5; potassium += 5; }
    if (vegetation === 'moderate') { nitrogen += 8; phosphorus += 3; }
    if (vegetation === 'bare') { nitrogen -= 10; phosphorus -= 5; potassium -= 5; }

    // Elevation effects
    if (elevation === 'high') { nitrogen -= 5; phosphorus -= 5; }
    if (elevation === 'low') { nitrogen += 5; }

    // Clamp values
    nitrogen = Math.max(5, Math.min(95, nitrogen));
    phosphorus = Math.max(5, Math.min(95, phosphorus));
    potassium = Math.max(5, Math.min(95, potassium));

    // --- Nutrient level labels ---
    function nutrientLabel(val) {
        if (val >= 70) return { en: 'High', hi: 'अधिक' };
        if (val >= 40) return { en: 'Medium', hi: 'मध्यम' };
        return { en: 'Low', hi: 'कम' };
    }

    // --- Erosion Risk ---
    let erosionScore = 0;
    if (slope === 'steep') erosionScore += 40;
    else if (slope === 'moderate') erosionScore += 25;
    else if (slope === 'gentle') erosionScore += 10;

    if (rainfall === 'high') erosionScore += 25;
    else if (rainfall === 'moderate') erosionScore += 10;

    if (vegetation === 'bare') erosionScore += 25;
    else if (vegetation === 'sparse') erosionScore += 15;
    else if (vegetation === 'moderate') erosionScore += 5;

    if (terrain === 'hilly') erosionScore += 10;

    let erosionRisk = 'Low';
    let erosionRiskHi = 'कम';
    if (erosionScore >= 60) { erosionRisk = 'High'; erosionRiskHi = 'अधिक (ख़तरनाक)'; }
    else if (erosionScore >= 30) { erosionRisk = 'Medium'; erosionRiskHi = 'मध्यम'; }

    // --- Water Retention ---
    let waterRetention = 'Medium';
    let waterRetentionHi = 'मध्यम';
    if (soilType === 'Black (Regur)' || soilType === 'Alluvial') {
        waterRetention = 'High'; waterRetentionHi = 'अच्छी (पानी रोकती है)';
    }
    if (soilType === 'Sandy' || soilType === 'Arid / Desert') {
        waterRetention = 'Low'; waterRetentionHi = 'कम (पानी जल्दी निकल जाता है)';
    }
    if (soilType === 'Laterite') {
        waterRetention = 'Low to Medium'; waterRetentionHi = 'कम से मध्यम';
    }
    if (slope === 'steep') {
        waterRetention = 'Low'; waterRetentionHi = 'कम (तेज़ ढलान से पानी बह जाता है)';
    }

    // --- Recommended Crops (bilingual) ---
    const cropMap = {
        'Alluvial': [
            { en: 'Rice', hi: 'धान/चावल' }, { en: 'Wheat', hi: 'गेहूँ' },
            { en: 'Sugarcane', hi: 'गन्ना' }, { en: 'Maize', hi: 'मक्का' },
            { en: 'Pulses', hi: 'दालें' }, { en: 'Vegetables', hi: 'सब्ज़ियाँ' }
        ],
        'Black (Regur)': [
            { en: 'Cotton', hi: 'कपास' }, { en: 'Soybean', hi: 'सोयाबीन' },
            { en: 'Sorghum', hi: 'ज्वार' }, { en: 'Wheat', hi: 'गेहूँ' },
            { en: 'Sunflower', hi: 'सूरजमुखी' }, { en: 'Chickpea', hi: 'चना' }
        ],
        'Red Soil': [
            { en: 'Groundnut', hi: 'मूँगफली' }, { en: 'Millets', hi: 'बाजरा/रागी' },
            { en: 'Tobacco', hi: 'तम्बाकू' }, { en: 'Pulses', hi: 'दालें' },
            { en: 'Potato', hi: 'आलू' }
        ],
        'Red Loamy': [
            { en: 'Groundnut', hi: 'मूँगफली' }, { en: 'Millets', hi: 'बाजरा/रागी' },
            { en: 'Vegetables', hi: 'सब्ज़ियाँ' }, { en: 'Pulses', hi: 'दालें' },
            { en: 'Fruits', hi: 'फल' }
        ],
        'Laterite': [
            { en: 'Tea', hi: 'चाय' }, { en: 'Coffee', hi: 'कॉफ़ी' },
            { en: 'Rubber', hi: 'रबर' }, { en: 'Cashew', hi: 'काजू' },
            { en: 'Coconut', hi: 'नारियल' }
        ],
        'Mountain / Podzol': [
            { en: 'Tea', hi: 'चाय' }, { en: 'Spices', hi: 'मसाले' },
            { en: 'Temperate Fruits', hi: 'सेब/नाशपाती' },
            { en: 'Medicinal Herbs', hi: 'जड़ी-बूटियाँ' }, { en: 'Potatoes', hi: 'आलू' }
        ],
        'Sandy': [
            { en: 'Coconut', hi: 'नारियल' }, { en: 'Cashew', hi: 'काजू' },
            { en: 'Casuarina', hi: 'सरू/झाऊ' }, { en: 'Watermelon', hi: 'तरबूज़' },
            { en: 'Groundnut', hi: 'मूँगफली' }
        ],
        'Arid / Desert': [
            { en: 'Bajra', hi: 'बाजरा' }, { en: 'Jowar', hi: 'ज्वार' },
            { en: 'Guar', hi: 'ग्वार' }, { en: 'Date Palm', hi: 'खजूर' },
            { en: 'Cactus Crops', hi: 'नागफनी की फसलें' }
        ],
        'Loamy': [
            { en: 'Wheat', hi: 'गेहूँ' }, { en: 'Maize', hi: 'मक्का' },
            { en: 'Vegetables', hi: 'सब्ज़ियाँ' }, { en: 'Fruits', hi: 'फल' },
            { en: 'Pulses', hi: 'दालें' }, { en: 'Oilseeds', hi: 'तिलहन' }
        ]
    };

    const recommendedCrops = cropMap[soilType] || cropMap['Loamy'];

    // Flat list for backward compat
    const recommendedCropNames = recommendedCrops.map(c => c.en);

    return {
        soilType,
        soilTypeHi,
        soilDescription,
        soilDescriptionHi,
        pH,
        nutrients: {
            nitrogen: Math.round(nitrogen),
            nitrogenLabel: nutrientLabel(nitrogen),
            phosphorus: Math.round(phosphorus),
            phosphorusLabel: nutrientLabel(phosphorus),
            potassium: Math.round(potassium),
            potassiumLabel: nutrientLabel(potassium)
        },
        erosionRisk,
        erosionRiskHi,
        erosionScore: Math.min(100, erosionScore),
        waterRetention,
        waterRetentionHi,
        recommendedCrops: recommendedCropNames,
        recommendedCropsBilingual: recommendedCrops,
        inputSummary: {
            terrain,
            slope,
            elevation,
            rainfall,
            vegetation
        }
    };
}

module.exports = { predictSoil };
