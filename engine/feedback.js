/**
 * Farmer feedback: System Usability Scale (Brooke 1996) + comprehension quiz.
 * Stores anonymous records (no name, phone, Aadhaar or location) as JSON lines.
 *
 * The Hindi SUS wording below is a DRAFT translation. It is NOT a validated Hindi SUS.
 * Before a pilot, do forward and back translation and a small cognitive check.
 */
// fs/path are loaded lazily so that this module also bundles for Cloudflare Pages
// Functions, where records go to D1 instead (functions/api/[[path]].js).
function nodeFs() { return { fs: require('fs'), path: require('path') }; }

const SUS_ITEMS = [
    { en: 'I think that I would like to use this app frequently.', hi: 'मुझे लगता है कि मैं यह ऐप बार-बार इस्तेमाल करना चाहूँगा।' },
    { en: 'I found the app unnecessarily complex.', hi: 'मुझे यह ऐप बेवजह मुश्किल लगा।' },
    { en: 'I thought the app was easy to use.', hi: 'मुझे यह ऐप इस्तेमाल करने में आसान लगा।' },
    { en: 'I think that I would need the support of a technical person to be able to use this app.', hi: 'मुझे लगता है कि यह ऐप चलाने के लिए मुझे किसी जानकार की मदद चाहिए होगी।' },
    { en: 'I found the various functions in this app were well integrated.', hi: 'मुझे ऐप के सभी हिस्से आपस में ठीक से जुड़े हुए लगे।' },
    { en: 'I thought there was too much inconsistency in this app.', hi: 'मुझे इस ऐप में बहुत ज़्यादा गड़बड़/असंगति लगी।' },
    { en: 'I would imagine that most people would learn to use this app very quickly.', hi: 'मुझे लगता है कि ज़्यादातर लोग यह ऐप बहुत जल्दी चलाना सीख जाएँगे।' },
    { en: 'I found the app very cumbersome to use.', hi: 'मुझे यह ऐप चलाना बहुत झंझट भरा लगा।' },
    { en: 'I felt very confident using the app.', hi: 'ऐप इस्तेमाल करते समय मुझे पूरा भरोसा था।' },
    { en: 'I needed to learn a lot of things before I could get going with this app.', hi: 'यह ऐप चलाने से पहले मुझे बहुत सी बातें सीखनी पड़ीं।' }
];
const SUS_SCALE = [
    { value: 1, en: 'Strongly disagree', hi: 'बिल्कुल असहमत' },
    { value: 2, en: 'Disagree', hi: 'असहमत' },
    { value: 3, en: 'Neutral', hi: 'न सहमत न असहमत' },
    { value: 4, en: 'Agree', hi: 'सहमत' },
    { value: 5, en: 'Strongly agree', hi: 'पूरी तरह सहमत' }
];

// Comprehension quiz. 'answer' may be a fixed value or 'soilType' / 'erosionRisk' (taken from the result shown).
const QUIZ = [
    { id: 'q1', en: 'Is the N, P, K number a laboratory measurement?', hi: 'क्या N, P, K का अंक लैब की माप है?',
        options: [{ v: 'yes', en: 'Yes', hi: 'हाँ' }, { v: 'no', en: 'No', hi: 'नहीं' }], answer: 'no' },
    { id: 'q2', en: 'Can you use the N number to decide how much urea to apply?', hi: 'क्या N के अंक से तय कर सकते हैं कि कितना यूरिया डालना है?',
        options: [{ v: 'yes', en: 'Yes', hi: 'हाँ' }, { v: 'no', en: 'No', hi: 'नहीं' }], answer: 'no' },
    { id: 'q3', en: 'What should you do before applying fertilizer?', hi: 'खाद डालने से पहले क्या करना चाहिए?',
        options: [{ v: 'app', en: 'Apply as per the app number', hi: 'ऐप के अंक के हिसाब से डालें' },
            { v: 'test', en: 'Get a soil test or ask the KVK', hi: 'मिट्टी जाँच करवाएँ या KVK से पूछें' },
            { v: 'more', en: 'Apply more than usual', hi: 'हमेशा से ज़्यादा डालें' }], answer: 'test' },
    { id: 'q4', en: 'Which soil type did the app estimate for your land?', hi: 'ऐप ने आपकी ज़मीन की कौन-सी मिट्टी बताई?',
        options: 'soilClasses', answer: 'soilType' },
    { id: 'q5', en: 'What erosion risk did the app show for your land?', hi: 'ऐप ने आपकी ज़मीन के कटाव का कौन-सा खतरा बताया?',
        options: [{ v: 'Low', en: 'Low', hi: 'कम' }, { v: 'Medium', en: 'Medium', hi: 'मध्यम' }, { v: 'High', en: 'High', hi: 'अधिक' }], answer: 'erosionRisk' }
];

function susScore(responses) {
    if (!Array.isArray(responses) || responses.length !== 10) return null;
    if (!responses.every(r => Number.isInteger(r) && r >= 1 && r <= 5)) return null;
    let s = 0;
    responses.forEach((r, i) => { s += (i % 2 === 0) ? r - 1 : 5 - r; }); // items 1,3,5,7,9 positive
    return s * 2.5;
}

function scoreQuiz(quiz, prediction) {
    if (!quiz || typeof quiz !== 'object') return null;
    let correct = 0, answered = 0;
    const detail = {};
    for (const q of QUIZ) {
        if (quiz[q.id] === undefined || quiz[q.id] === '') continue;
        answered++;
        const expected = q.answer === 'soilType' ? prediction.soilType : q.answer === 'erosionRisk' ? prediction.erosionRisk : q.answer;
        const ok = quiz[q.id] === expected;
        detail[q.id] = ok;
        if (ok) correct++;
    }
    return { answered, correct, detail };
}

// ---------------------------------------------------------------------------
// Anonymous JSON-lines store. DATA_DIR must be on persistent storage in production
// (e.g. a Render disk); on an ephemeral file system the records are lost on redeploy.
// ---------------------------------------------------------------------------
function dataDir() { const { path } = nodeFs(); return process.env.DATA_DIR || path.join(__dirname, '..', 'data'); }

function makeRecord(kind, record) {
    return { kind, ts: new Date().toISOString(), ...record };
}

function appendRecord(kind, record) {
    const { fs, path } = nodeFs();
    const dir = dataDir();
    fs.mkdirSync(dir, { recursive: true });
    const line = JSON.stringify(makeRecord(kind, record)) + '\n';
    fs.appendFileSync(path.join(dir, `${kind}.jsonl`), line);
}

function readRecords(kind) {
    const { fs, path } = nodeFs();
    const file = path.join(dataDir(), `${kind}.jsonl`);
    if (!fs.existsSync(file)) return [];
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

function flatten(obj, prefix = '', out = {}) {
    for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}_${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
        else out[key] = Array.isArray(v) ? v.join(';') : v;
    }
    return out;
}

function toCsv(records) {
    const rows = records.map(r => flatten(r));
    const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const esc = v => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n') + '\n';
}

module.exports = { SUS_ITEMS, SUS_SCALE, QUIZ, susScore, scoreQuiz, makeRecord, appendRecord, readRecords, toCsv };
