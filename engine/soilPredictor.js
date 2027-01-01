/**
 * Soil Predictor — rule-based screening engine (rules version 1.1.0)
 *
 * Maps five categorical answers (terrain, slope, elevation, rainfall, vegetation)
 * to a screening-level soil profile. All rules are held in the tables below so
 * that they can be published verbatim (see scripts/export-rules.js -> docs/RULES.md).
 *
 * IMPORTANT: outputs are screening estimates derived from authored rules.
 * They are NOT laboratory measurements. N/P/K values are relative indices on a
 * 0-100 scale; they are not percentages, not kg/ha and must not be converted
 * into fertilizer doses. The organic-carbon output is a screening CLASS shown as
 * a Soil Health Card range (0.0-0.5 / 0.5-0.75 / 0.75-1.0 % OC); it is not a
 * measured value.
 *
 * Bilingual: English + Hindi (हिन्दी)
 */

const RULES_VERSION = '1.2.0'; // v1.2.0 adds the organic-carbon screening class; all v1.1.0 outputs unchanged

// ---------------------------------------------------------------------------
// 1. Input domain (the only accepted values). Thresholds are shown to users.
// ---------------------------------------------------------------------------
const INPUT_DOMAIN = {
    terrain: ['hilly', 'plain', 'plateau', 'coastal'],
    slope: ['flat', 'gentle', 'moderate', 'steep'],            // 0-5°, 5-15°, 15-30°, >30°
    elevation: ['low', 'mid', 'high'],                          // <500 m, 500-1500 m, >1500 m
    rainfall: ['low', 'moderate', 'high'],                      // <500, 500-1500, >1500 mm/yr
    vegetation: ['bare', 'sparse', 'moderate', 'dense']
};

const INPUT_THRESHOLDS = {
    slope: { flat: '0–5°', gentle: '5–15°', moderate: '15–30°', steep: '>30°' },
    elevation: { low: '<500 m', mid: '500–1500 m', high: '>1500 m' },
    rainfall: { low: '<500 mm/yr', moderate: '500–1500 mm/yr', high: '>1500 mm/yr' },
    // No numeric threshold is defined for these two inputs in v1.1.0 (user's visual judgement)
    vegetation: { bare: 'visual judgement', sparse: 'visual judgement', moderate: 'visual judgement', dense: 'visual judgement' },
    terrain: { hilly: 'landform', plain: 'landform', plateau: 'landform', coastal: 'landform' }
};

/**
 * Validate an answers object. Returns { valid, errors }.
 * Every field is required and must be one of INPUT_DOMAIN[field].
 * Free text never reaches the rule engine or the language model.
 */
function validateAnswers(answers) {
    const errors = [];
    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
        return { valid: false, errors: ['answers must be an object'] };
    }
    for (const field of Object.keys(INPUT_DOMAIN)) {
        const value = answers[field];
        if (value === undefined || value === null || value === '') {
            errors.push(`missing field: ${field}`);
        } else if (!INPUT_DOMAIN[field].includes(value)) {
            errors.push(`invalid value for ${field}: must be one of ${INPUT_DOMAIN[field].join(', ')}`);
        }
    }
    return { valid: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// 2. Soil-class rules. Ordered: the FIRST matching rule wins.
//    The four terrain catch-all rules (R9, R10 and the coastal rule R1) make
//    the rule set complete for every valid input, so no default class exists.
// ---------------------------------------------------------------------------
const SOIL_CLASSES = {
    'Sandy': {
        hi: 'रेतीली मिट्टी',
        description: 'Sandy soil commonly found in coastal regions, with good drainage but low nutrient retention.',
        descriptionHi: 'समुद्र तटीय इलाकों में पाई जाने वाली रेतीली मिट्टी। पानी अच्छे से निकल जाता है, लेकिन खाद-पोषण कम टिकता है।'
    },
    'Alluvial': {
        hi: 'जलोढ़ मिट्टी',
        description: 'Alluvial soil formed by river deposits, generally suited to a wide range of crops.',
        descriptionHi: 'नदियों द्वारा लाई गई जलोढ़ मिट्टी। कई तरह की फसलों के लिए अच्छी है।'
    },
    'Arid / Desert': {
        hi: 'शुष्क / रेगिस्तानी मिट्टी',
        description: 'Dry, sandy soil with low organic matter. Requires irrigation and soil amendments.',
        descriptionHi: 'सूखी रेतीली मिट्टी जिसमें जैविक तत्व कम हैं। सिंचाई और खाद डालना ज़रूरी है।'
    },
    'Black (Regur)': {
        hi: 'काली मिट्टी (रेगुर)',
        description: 'Clay-rich black soil with good moisture retention, commonly used for cotton and soybean.',
        descriptionHi: 'काली मिट्टी जो चिकनी और नमी रोकने में अच्छी है। कपास और सोयाबीन के लिए बढ़िया।'
    },
    'Red Soil': {
        hi: 'लाल मिट्टी',
        description: 'Iron-rich red soil, moderately fertile, needs organic matter supplementation.',
        descriptionHi: 'लोहे से भरपूर लाल मिट्टी। ठीक-ठाक उपजाऊ है, लेकिन गोबर की खाद डालनी चाहिए।'
    },
    'Mountain / Podzol': {
        hi: 'पहाड़ी मिट्टी',
        description: 'Acidic mountain soil with high organic content but leached nutrients.',
        descriptionHi: 'पहाड़ों की तेज़ाबी मिट्टी। जैविक तत्व ज़्यादा हैं, लेकिन पोषक तत्व पानी से बह जाते हैं।'
    },
    'Laterite': {
        hi: 'लैटेराइट मिट्टी',
        description: 'Leached laterite soil, rich in iron/aluminium oxides, low in bases.',
        descriptionHi: 'लैटेराइट मिट्टी जिसमें लोहा/एल्युमीनियम ज़्यादा है और पोषक तत्व कम।'
    },
    'Red Loamy': {
        hi: 'लाल दोमट मिट्टी',
        description: 'Red loamy soil found in low hills, moderate fertility with good drainage.',
        descriptionHi: 'छोटी पहाड़ियों की लाल दोमट मिट्टी। ठीक-ठाक उपजाऊ है और पानी अच्छे से निकलता है।'
    }
};

// Each rule: id, conditions (all must hold; omitted field = any value), class.
const SOIL_RULES = [
    { id: 'R1', when: { terrain: 'coastal' }, soilType: 'Sandy' },
    { id: 'R2', when: { terrain: 'plain', rainfall: 'high' }, soilType: 'Alluvial' },
    { id: 'R3', when: { terrain: 'plain', rainfall: 'low' }, soilType: 'Arid / Desert' },
    { id: 'R4', when: { terrain: 'plateau', rainfall: 'moderate' }, soilType: 'Black (Regur)' },
    { id: 'R5', when: { terrain: 'plateau', rainfall: 'low' }, soilType: 'Red Soil' },
    { id: 'R6', when: { terrain: 'hilly', elevation: 'high' }, soilType: 'Mountain / Podzol' },
    { id: 'R7', when: { terrain: 'hilly', elevation: 'mid' }, soilType: 'Laterite' },
    { id: 'R8', when: { terrain: 'hilly', elevation: 'low' }, soilType: 'Red Loamy' },
    { id: 'R9', when: { terrain: 'plain' }, soilType: 'Alluvial' },          // plain + moderate rainfall
    { id: 'R10', when: { terrain: 'plateau' }, soilType: 'Black (Regur)' }   // plateau + high rainfall
];

function matchSoilRule(answers) {
    for (const rule of SOIL_RULES) {
        const ok = Object.entries(rule.when).every(([k, v]) => answers[k] === v);
        if (ok) return rule;
    }
    // Unreachable for validated input (proved by the exhaustive test).
    throw new Error('No soil rule matched; input was not validated');
}

// ---------------------------------------------------------------------------
// 3. Characteristic pH interval per class (class-level assumption, not a measurement)
// ---------------------------------------------------------------------------
const PH_BY_CLASS = {
    'Mountain / Podzol': { min: 4.5, max: 5.5, label: 'Strongly Acidic', labelHi: 'बहुत तेज़ाबी' },
    'Laterite': { min: 5.0, max: 6.0, label: 'Acidic', labelHi: 'तेज़ाबी' },
    'Sandy': { min: 7.0, max: 8.5, label: 'Alkaline', labelHi: 'क्षारीय (खारी)' },
    'Arid / Desert': { min: 7.0, max: 8.5, label: 'Alkaline', labelHi: 'क्षारीय (खारी)' },
    'Black (Regur)': { min: 7.0, max: 8.0, label: 'Slightly Alkaline', labelHi: 'हल्की क्षारीय' },
    'Alluvial': { min: 6.5, max: 7.5, label: 'Neutral to Slightly Alkaline', labelHi: 'सामान्य से हल्की क्षारीय' },
    'Red Soil': { min: 5.5, max: 6.5, label: 'Slightly Acidic', labelHi: 'हल्की तेज़ाबी' },
    'Red Loamy': { min: 5.5, max: 6.5, label: 'Slightly Acidic', labelHi: 'हल्की तेज़ाबी' }
};

// ---------------------------------------------------------------------------
// 4. Relative N/P/K screening index: base 50, additive modifiers, clamp 5-95.
//    Values are [N, P, K]. Unlisted categories add 0.
// ---------------------------------------------------------------------------
const NPK_BASE = 50;
const NPK_CLAMP = { min: 5, max: 95 };
const NPK_MODIFIERS = {
    terrain: { plain: [15, 10, 10], hilly: [-15, -10, 0], coastal: [-10, -15, 5], plateau: [0, 0, 10] },
    slope: { steep: [-20, -15, -10], moderate: [-10, -8, -5], gentle: [-3, -2, 0], flat: [0, 0, 0] },
    rainfall: { high: [-10, 0, -5], low: [0, 5, 0], moderate: [5, 5, 5] },
    vegetation: { dense: [15, 5, 5], moderate: [8, 3, 0], sparse: [0, 0, 0], bare: [-10, -5, -5] },
    elevation: { high: [-5, -5, 0], low: [5, 0, 0], mid: [0, 0, 0] }
};
const NUTRIENT_CUTOFFS = { medium: 40, high: 70 }; // <40 low, 40-69 medium, >=70 high

function nutrientLabel(val) {
    if (val >= NUTRIENT_CUTOFFS.high) return { en: 'High', hi: 'अधिक' };
    if (val >= NUTRIENT_CUTOFFS.medium) return { en: 'Medium', hi: 'मध्यम' };
    return { en: 'Low', hi: 'कम' };
}

function npkIndices(answers) {
    let n = NPK_BASE, p = NPK_BASE, k = NPK_BASE;
    for (const field of ['terrain', 'slope', 'rainfall', 'vegetation', 'elevation']) {
        const m = NPK_MODIFIERS[field][answers[field]] || [0, 0, 0];
        n += m[0]; p += m[1]; k += m[2];
    }
    const clamp = v => Math.max(NPK_CLAMP.min, Math.min(NPK_CLAMP.max, v));
    return { nitrogen: clamp(n), phosphorus: clamp(p), potassium: clamp(k) };
}

// ---------------------------------------------------------------------------
// 5. Erosion screening score: additive points, capped at 100.
// ---------------------------------------------------------------------------
const EROSION_POINTS = {
    slope: { flat: 0, gentle: 10, moderate: 25, steep: 40 },
    rainfall: { low: 0, moderate: 10, high: 25 },
    vegetation: { dense: 0, moderate: 5, sparse: 15, bare: 25 },
    terrain: { hilly: 10, plain: 0, plateau: 0, coastal: 0 }
};
const EROSION_CUTOFFS = { medium: 30, high: 60 }; // <30 low, 30-59 medium, >=60 high

function erosionScore(answers) {
    let s = 0;
    for (const field of Object.keys(EROSION_POINTS)) s += EROSION_POINTS[field][answers[field]] || 0;
    return Math.min(100, s);
}

function erosionClass(score) {
    if (score >= EROSION_CUTOFFS.high) return { en: 'High', hi: 'अधिक (ख़तरनाक)' };
    if (score >= EROSION_CUTOFFS.medium) return { en: 'Medium', hi: 'मध्यम' };
    return { en: 'Low', hi: 'कम' };
}

// ---------------------------------------------------------------------------
// 5b. Organic-carbon (OC) screening class (rules 1.2.0). Additive points, then
//     mapped to the Soil Health Card OC classes (Walkley-Black, %):
//     Low 0.0-0.5, Medium 0.5-0.75, High 0.75-1.0 (values above 1.0 are also High).
//     Direction of each modifier: OC rises with vegetation cover, rainfall and
//     cooler (high) elevation; falls with erosion on moderate/steep slopes and
//     in coarse coastal sands. Sizes are the authors' judgement, not calibrated.
// ---------------------------------------------------------------------------
const CARBON_POINTS = {
    vegetation: { bare: -2, sparse: -1, moderate: 0, dense: 1 },
    rainfall: { low: -1, moderate: 0, high: 1 },
    elevation: { low: 0, mid: 0, high: 1 },
    slope: { flat: 0, gentle: 0, moderate: -1, steep: -1 },
    terrain: { coastal: -1, plain: 0, plateau: 0, hilly: 0 }
};
const CARBON_CUTOFFS = { medium: 0, high: 2 }; // score <=-1 Low, 0-1 Medium, >=2 High
const CARBON_CLASSES = {
    Low: { en: 'Low', hi: 'कम', range: '0.0–0.5', min: 0.0, max: 0.5 },
    Medium: { en: 'Medium', hi: 'मध्यम', range: '0.5–0.75', min: 0.5, max: 0.75 },
    High: { en: 'High', hi: 'अधिक', range: '0.75–1.0', min: 0.75, max: 1.0 }
};

function carbonScore(answers) {
    let s = 0;
    for (const field of Object.keys(CARBON_POINTS)) s += CARBON_POINTS[field][answers[field]] || 0;
    return s;
}

function carbonClass(score) {
    if (score >= CARBON_CUTOFFS.high) return CARBON_CLASSES.High;
    if (score >= CARBON_CUTOFFS.medium) return CARBON_CLASSES.Medium;
    return CARBON_CLASSES.Low;
}

// ---------------------------------------------------------------------------
// 6. Water-retention class: by soil class, then steep slope overrides to Low.
// ---------------------------------------------------------------------------
const WATER_BY_CLASS = {
    'Black (Regur)': { en: 'High', hi: 'अच्छी (पानी रोकती है)' },
    'Alluvial': { en: 'High', hi: 'अच्छी (पानी रोकती है)' },
    'Sandy': { en: 'Low', hi: 'कम (पानी जल्दी निकल जाता है)' },
    'Arid / Desert': { en: 'Low', hi: 'कम (पानी जल्दी निकल जाता है)' },
    'Laterite': { en: 'Low to Medium', hi: 'कम से मध्यम' },
    'Red Soil': { en: 'Medium', hi: 'मध्यम' },
    'Red Loamy': { en: 'Medium', hi: 'मध्यम' },
    'Mountain / Podzol': { en: 'Medium', hi: 'मध्यम' }
};
const WATER_STEEP_OVERRIDE = { en: 'Low', hi: 'कम (तेज़ ढलान से पानी बह जाता है)' };

// ---------------------------------------------------------------------------
// 7. Candidate crops per soil class (preliminary options, not site-specific advice)
// ---------------------------------------------------------------------------
const CROPS_BY_CLASS = {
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
    ]
};

// ---------------------------------------------------------------------------
// 8. Caveats / uncertainty flags shown with every result (EN + HI).
//    These do not change any value; they tell the user what the value cannot show.
// ---------------------------------------------------------------------------
const CAVEATS = {
    screening: {
        en: 'This is a screening estimate from five answers. It is not a laboratory soil test. Get a Soil Health Card test (or ask your KVK) before you apply fertilizer, lime or gypsum.',
        hi: 'यह पाँच सवालों के जवाब से बना अनुमान है, लैब की मिट्टी जाँच नहीं। खाद, चूना या जिप्सम डालने से पहले मृदा स्वास्थ्य कार्ड जाँच करवाएँ या अपने कृषि विज्ञान केंद्र (KVK) से पूछें।'
    },
    npkIndex: {
        en: 'N, P and K values are relative indices on a 0–100 scale. They are not percentages and not kg/ha. Do not use them to decide fertilizer doses.',
        hi: 'N, P, K के अंक 0–100 के सापेक्ष सूचकांक हैं। ये प्रतिशत या किलो/हेक्टेयर नहीं हैं। इनसे खाद की मात्रा तय न करें।'
    },
    nitrogenLowInIndia: {
        en: 'Most Indian soils test low in available nitrogen. Do not reduce nitrogen fertilizer because this index shows Medium or High.',
        hi: 'भारत की ज़्यादातर मिट्टियों में उपलब्ध नाइट्रोजन कम पाई जाती है। सूचकांक मध्यम या अधिक दिखे, तब भी इस आधार पर नाइट्रोजन खाद कम न करें।'
    },
    coastal: {
        en: 'Coastal land can also have alluvial, laterite or saline soils, not only sandy soil. Confirm with a local soil test.',
        hi: 'तटीय ज़मीन में रेतीली के अलावा जलोढ़, लैटेराइट या खारी मिट्टी भी हो सकती है। स्थानीय मिट्टी जाँच से पक्का करें।'
    },
    plateauBlack: {
        en: 'Some plateaus (for example the Chotanagpur plateau) mostly have red and laterite soils, not black soil. Confirm with a local soil test.',
        hi: 'कुछ पठारों (जैसे छोटानागपुर पठार) में ज़्यादातर लाल और लैटेराइट मिट्टी होती है, काली नहीं। स्थानीय मिट्टी जाँच से पक्का करें।'
    },
    plainRainfall: {
        en: 'On plains, alluvial soil depends on river deposits, not on rainfall alone. Confirm the soil type with a local soil test.',
        hi: 'मैदानों में जलोढ़ मिट्टी नदियों की गाद से बनती है, सिर्फ़ बारिश से नहीं। मिट्टी का प्रकार स्थानीय जाँच से पक्का करें।'
    },
    organicCarbon: {
        en: 'The organic carbon range is a screening class from your answers, not a measured value. Only a Soil Health Card test gives your real organic carbon.',
        hi: 'जैविक कार्बन की सीमा आपके जवाबों से बना अनुमान है, मापी गई मात्रा नहीं। असली जैविक कार्बन सिर्फ़ मृदा स्वास्थ्य कार्ड जाँच से पता चलता है।'
    },
    crops: {
        en: 'Crops listed are general options for this soil type. Check season, irrigation, local variety and market with your KVK before sowing.',
        hi: 'दी गई फसलें इस मिट्टी के लिए सामान्य विकल्प हैं। बुआई से पहले मौसम, सिंचाई, स्थानीय किस्म और बाज़ार के बारे में KVK से सलाह लें।'
    }
};

function caveatsFor(answers, soilType, nutrients) {
    const list = [CAVEATS.screening, CAVEATS.npkIndex];
    if (nutrients.nitrogen >= NUTRIENT_CUTOFFS.medium) list.push(CAVEATS.nitrogenLowInIndia);
    if (answers.terrain === 'coastal') list.push(CAVEATS.coastal);
    if (answers.terrain === 'plateau' && soilType === 'Black (Regur)') list.push(CAVEATS.plateauBlack);
    if (answers.terrain === 'plain') list.push(CAVEATS.plainRainfall);
    list.push(CAVEATS.organicCarbon);
    list.push(CAVEATS.crops);
    return list;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------
function predictSoil(answers) {
    const check = validateAnswers(answers);
    if (!check.valid) {
        const err = new Error('Invalid answers: ' + check.errors.join('; '));
        err.code = 'INVALID_INPUT';
        err.details = check.errors;
        throw err;
    }
    const { terrain, slope, elevation, rainfall, vegetation } = answers;

    const rule = matchSoilRule(answers);
    const soilType = rule.soilType;
    const cls = SOIL_CLASSES[soilType];
    const pH = { ...PH_BY_CLASS[soilType] };

    const npk = npkIndices(answers);
    const eScore = erosionScore(answers);
    const eClass = erosionClass(eScore);

    const cScore = carbonScore(answers);
    const cClass = carbonClass(cScore);

    const water = slope === 'steep' ? WATER_STEEP_OVERRIDE : WATER_BY_CLASS[soilType];

    const recommendedCrops = CROPS_BY_CLASS[soilType];

    return {
        rulesVersion: RULES_VERSION,
        soilRuleId: rule.id,
        soilType,
        soilTypeHi: cls.hi,
        soilDescription: cls.description,
        soilDescriptionHi: cls.descriptionHi,
        pH,
        nutrients: {
            scale: 'relative screening index 0-100 (not %, not kg/ha)',
            nitrogen: Math.round(npk.nitrogen),
            nitrogenLabel: nutrientLabel(npk.nitrogen),
            phosphorus: Math.round(npk.phosphorus),
            phosphorusLabel: nutrientLabel(npk.phosphorus),
            potassium: Math.round(npk.potassium),
            potassiumLabel: nutrientLabel(npk.potassium)
        },
        erosionRisk: eClass.en,
        erosionRiskHi: eClass.hi,
        erosionScore: eScore,
        organicCarbon: {
            scale: 'screening class on the Soil Health Card organic-carbon scale (% OC); not a measured value',
            class: cClass.en,
            classHi: cClass.hi,
            range: cClass.range,
            min: cClass.min,
            max: cClass.max,
            score: cScore
        },
        waterRetention: water.en,
        waterRetentionHi: water.hi,
        recommendedCrops: recommendedCrops.map(c => c.en),
        recommendedCropsBilingual: recommendedCrops,
        caveats: caveatsFor(answers, soilType, npk),
        inputSummary: { terrain, slope, elevation, rainfall, vegetation }
    };
}

module.exports = {
    predictSoil,
    validateAnswers,
    nutrientLabel,
    erosionClass,
    erosionScore,
    npkIndices,
    carbonScore,
    carbonClass,
    RULES_VERSION,
    INPUT_DOMAIN,
    INPUT_THRESHOLDS,
    SOIL_RULES,
    SOIL_CLASSES,
    PH_BY_CLASS,
    NPK_BASE,
    NPK_CLAMP,
    NPK_MODIFIERS,
    NUTRIENT_CUTOFFS,
    EROSION_POINTS,
    EROSION_CUTOFFS,
    CARBON_POINTS,
    CARBON_CUTOFFS,
    CARBON_CLASSES,
    WATER_BY_CLASS,
    WATER_STEEP_OVERRIDE,
    CROPS_BY_CLASS,
    CAVEATS
};
