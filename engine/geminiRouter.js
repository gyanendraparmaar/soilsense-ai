/**
 * Gemini model rotation (pure logic: no network or storage, so tests can import it).
 * JavaScript port of the router used in the authors' Social Huub project (gemini-router.ts).
 *
 * The free Gemini tier gives each model its own small quota (e.g. 5 requests/minute and 20/day
 * for a Flash model, 15/min and 500/day for a Flash-Lite model). One busy model must not stop the
 * app, so every request picks a model from all usable ones:
 *
 * 1. Candidates: the text models the key can use (models.list), minus image/audio/embedding/live.
 * 2. Health: a model in cooldown is skipped. Cooldowns come from real failures: 429 per minute
 *    (Google's retry delay), 429 per day (until midnight Pacific, when the free quota resets),
 *    503 overload (exponential backoff), unsupported model (long cooldown).
 * 3. Quota: requests sent to each model this minute and today are counted, and a model at its
 *    limit is skipped before Google has to refuse it.
 * 4. Order: a farmer is waiting, so the default preference is "fast": Flash-Lite first, then
 *    Flash, then Gemma. Inside a tier the least-used model goes first, so the load rotates.
 * 5. Failover: a failed request moves on to the next model at once (no waiting on the same model).
 *
 * The rule engine decides every value; the model only rewrites text, and every answer is still
 * checked by validateGeminiOutput() in geminiService.js.
 */

const MINUTE = 60000;
const HOUR = 60 * MINUTE;

// Free-tier limits seen on the AI Studio rate-limit page (2026-12-02). Matched by id prefix.
const KNOWN_LIMITS = [
    { prefix: 'gemini-3.8-flash-lite', rpm: 15, rpd: 500, tpm: 250000 },
    { prefix: 'gemini-3.8-flash', rpm: 5, rpd: 20, tpm: 250000 },
    { prefix: 'gemini-3.6-flash', rpm: 5, rpd: 20, tpm: 250000 },
    { prefix: 'gemini-3.5-flash-lite', rpm: 15, rpd: 500, tpm: 250000 },
    { prefix: 'gemini-3.1-flash-lite', rpm: 15, rpd: 500, tpm: 250000 },
    { prefix: 'gemini-3-flash', rpm: 5, rpd: 20, tpm: 250000 },
    { prefix: 'gemini-2.5-flash-lite', rpm: 10, rpd: 20, tpm: 250000 },
    { prefix: 'gemini-4-hydrogen', rpm: 5, rpd: 20, tpm: 250000 },
    { prefix: 'gemma-4', rpm: 30, rpd: 14400, tpm: 16000 }
];
const UNKNOWN_LIMITS = { rpm: 5, rpd: 20, tpm: 250000 };

// Never worth a request: free quota 0 (Pro, some Gemini 4, Gemini 2) or retired for new keys (2.5).
const ZERO_QUOTA = [/^gemini-(\d+(\.\d+)?)-pro\b/, /^gemini-4-(neon|carbon|argon)\b/, /^gemini-2(\.0)?-flash\b/, /^gemini-2\.5-/];

// Not text-in/JSON-out chat models.
const NOT_TEXT = /(tts|image|imagen|veo|lyria|embed|aqa|live|audio|transcribe|translate|robotics|computer-use|nano-banana|genie|omni|decision|deep-research|antigravity|learnlm|vision)/;

// Used when models.list fails (newest first inside each tier).
const FALLBACK_MODEL_IDS = [
    'gemini-3.8-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite',
    'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3-flash',
    'gemma-4-27b-it'
];

function profileFor(rawId) {
    const id = String(rawId).replace(/^models\//, '').toLowerCase();
    if (NOT_TEXT.test(id)) return null;
    if (ZERO_QUOTA.some(re => re.test(id))) return null;
    const isGemma = /^gemma-/.test(id);
    const isGemini = /^gemini-/.test(id);
    if (!isGemma && !isGemini) return null;
    if (!/^gem(?:ini|ma)-\d/.test(id)) return null; // version-less aliases share another quota
    if (isGemma && !/^gemma-4/.test(id)) return null;
    if (isGemma) {
        const m = /-(\d+)b\b/.exec(id);
        if (Number(m ? m[1] : 0) < 12) return null;
    }
    const vm = /^gem(?:ini|ma)-(\d+(?:\.\d+)?)/.exec(id);
    const version = Number(vm ? vm[1] : 0);
    const lite = /flash-lite/.test(id);
    const flash = /flash/.test(id) && !lite;
    const tier = isGemma ? 3 : flash ? 1 : lite ? 2 : 4;
    const known = KNOWN_LIMITS.find(k => id === k.prefix || id.startsWith(`${k.prefix}-`));
    const limits = known && /flash-lite/.test(known.prefix) === lite ? known : UNKNOWN_LIMITS;
    return { id: String(rawId).replace(/^models\//, ''), tier, version, rpm: limits.rpm, rpd: limits.rpd, tpm: limits.tpm };
}

function candidateModels(ids) {
    const profiles = ids.map(profileFor).filter(Boolean);
    const stable = new Set(profiles.map(p => p.id).filter(id => !/(preview|exp|-\d{2}-\d{4}|-\d{3}$|latest)/.test(id)));
    const base = id => id.replace(/-(preview|exp)(-[\w-]*)?$/, '').replace(/-latest$/, '').replace(/-\d{3}$/, '');
    const seen = new Set();
    const out = [];
    for (const p of profiles) {
        const b = base(p.id);
        if (p.id !== b && stable.has(b)) continue;
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        out.push(p);
    }
    return out;
}

function pacificDay(now) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function nextPacificMidnight(now) {
    const today = pacificDay(now);
    let t = now;
    while (pacificDay(t) === today) t += 15 * MINUTE;
    let lo = t - 15 * MINUTE, hi = t;
    while (hi - lo > 1000) {
        const mid = Math.floor((lo + hi) / 2);
        if (pacificDay(mid) === today) lo = mid; else hi = mid;
    }
    return hi + MINUTE;
}

function usage(state, now) {
    const day = pacificDay(now);
    const minute = Math.floor(now / MINUTE);
    return {
        today: state && state.day === day ? (state.n || 0) : 0,
        thisMinute: state && state.minute === minute ? (state.m || 0) : 0
    };
}

function recordRequest(state, now) {
    const u = usage(state, now);
    state.day = pacificDay(now);
    state.n = u.today + 1;
    state.minute = Math.floor(now / MINUTE);
    state.m = u.thisMinute + 1;
    return state;
}

const TIER_ORDER = { quality: [1, 2, 3, 4], capacity: [2, 3, 1, 4], fast: [2, 1, 3, 4] };

function rankModels(models, states, now, opts) {
    const random = opts.random || Math.random;
    const tierOrder = TIER_ORDER[opts.preference || 'fast'];
    const scored = models
        .filter(p => {
            const s = states[p.id];
            if (s && s.cooldownUntil && s.cooldownUntil > now) return false;
            const u = usage(s, now);
            if (u.today >= p.rpd || u.thisMinute >= p.rpm) return false;
            return (opts.estTokens || 0) <= p.tpm * 0.9;
        })
        .map(p => {
            const u = usage(states[p.id], now);
            const load = Math.max(u.today / p.rpd, u.thisMinute / p.rpm);
            return { p, tierRank: tierOrder.indexOf(p.tier), load, strikes: (states[p.id] && states[p.id].strikes) || 0, jitter: random() };
        });
    scored.sort((a, b) =>
        Number(b.p.id === opts.preferred) - Number(a.p.id === opts.preferred) ||
        a.tierRank - b.tierRank ||
        a.strikes - b.strikes ||
        (Math.abs(a.load - b.load) > 0.02 ? a.load - b.load : 0) ||
        b.p.version - a.p.version ||
        a.jitter - b.jitter);
    return scored.map(s => s.p);
}

// Reads an error from @google/generative-ai (status + message) or our own checks (badOutput).
function classifyFailure(err) {
    const e = err || {};
    const status = typeof e.status === 'number' ? e.status : undefined;
    let text = e && typeof e.message === 'string' ? e.message : String(err);
    try { if (e.errorDetails) text += ` ${JSON.stringify(e.errorDetails)}`; } catch (_) { /* ignore */ }
    if (e.badOutput) return { kind: 'bad_output' };
    if (status === 429 || (status === undefined && /RESOURCE_EXHAUSTED|quota exceeded|\[429/i.test(text))) {
        if (/limit:\s*0\b/.test(text)) return { kind: 'no_quota' };
        if (/PerDay|per day|daily/i.test(text)) return { kind: 'rate_day' };
        return { kind: 'rate_minute', retryAfterMs: retryDelayMs(text) };
    }
    if (status === 401 || status === 403 || /API key not valid|API_KEY_INVALID|PERMISSION_DENIED/i.test(text)) return { kind: 'auth' };
    if (status === 404 || /\[404/.test(text)) return { kind: 'unsupported' };
    if (status === 400 || /\[400/.test(text)) {
        if (/json mode|response_mime_type|responseMimeType|response_schema|responseSchema|json_schema|structured output/i.test(text)) return { kind: 'no_json_mode' };
        if (/model|not supported|unsupported|not found|not available/i.test(text)) return { kind: 'unsupported' };
        return { kind: 'fatal' };
    }
    if ((status !== undefined && status >= 500) || /\[5\d\d/.test(text)) return { kind: 'overloaded' };
    if (/timed? ?out|timeout|ECONNRESET|ETIMEDOUT|fetch failed|network|socket|Connection error|aborted/i.test(`${e.name || ''} ${text}`)) {
        return { kind: 'overloaded' };
    }
    return { kind: 'fatal' };
}

function retryDelayMs(text) {
    const m = /retry in\s*([\d.]+)\s*s/i.exec(text) || /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(text);
    return m ? Math.ceil(Number(m[1]) * 1000) : undefined;
}

const NOT_SERVED = ['rate_minute', 'rate_day', 'no_quota', 'overloaded', 'unsupported', 'no_json_mode'];

function refundRequest(state, now) {
    if (state.day === pacificDay(now) && (state.n || 0) > 0) state.n -= 1;
    if (state.minute === Math.floor(now / MINUTE) && (state.m || 0) > 0) state.m -= 1;
}

function recordFailure(state, failure, now) {
    if (NOT_SERVED.includes(failure.kind)) refundRequest(state, now);
    const strikes = (state.strikes || 0) + 1;
    state.strikes = strikes;
    switch (failure.kind) {
        case 'rate_minute':
            state.cooldownUntil = now + Math.min(Math.max(failure.retryAfterMs || MINUTE, 5000) + 1000, 10 * MINUTE);
            state.reason = 'rate limit (per minute)';
            break;
        case 'rate_day':
            state.cooldownUntil = nextPacificMidnight(now);
            state.reason = 'daily quota used up';
            break;
        case 'no_quota':
            state.cooldownUntil = now + 7 * 24 * HOUR;
            state.reason = 'no free quota for this model';
            break;
        case 'overloaded':
            state.cooldownUntil = now + Math.min(20000 * 2 ** (strikes - 1), 15 * MINUTE);
            state.reason = 'overloaded (503) or timed out';
            break;
        case 'unsupported':
            state.cooldownUntil = now + 24 * HOUR;
            state.reason = 'model not available for this request';
            break;
        case 'bad_output':
            state.cooldownUntil = now + Math.min(30000 * strikes, 10 * MINUTE);
            state.reason = 'answer was not valid JSON or failed the safety checks';
            break;
        case 'no_json_mode':
            state.noJsonMode = true;
            state.strikes = strikes - 1; // a format switch, not a failure
            break;
        default:
            break;
    }
    return state;
}

function recordSuccess(state, now) {
    delete state.cooldownUntil;
    delete state.reason;
    state.strikes = 0;
    state.okAt = now;
    return state;
}

const TIER_OVERLOAD_LIMIT = 2;

function overloadedTiers(failures) {
    const counts = new Map();
    for (const f of failures) if (f.kind === 'overloaded') counts.set(f.tier, (counts.get(f.tier) || 0) + 1);
    return new Set([...counts].filter(([, n]) => n >= TIER_OVERLOAD_LIMIT).map(([tier]) => tier));
}

function estimateTokens(...texts) {
    return Math.ceil(texts.reduce((sum, t) => sum + String(t).length, 0) / 3.5);
}

function soonestFree(models, states, now) {
    let best = null;
    for (const p of models) {
        const s = states[p.id];
        const u = usage(s, now);
        let at = Math.max(now, (s && s.cooldownUntil) || 0);
        if (u.today >= p.rpd) at = Math.max(at, nextPacificMidnight(now));
        else if (u.thisMinute >= p.rpm) at = Math.max(at, (Math.floor(now / MINUTE) + 1) * MINUTE);
        if (!best || at < best.at) best = { id: p.id, at };
    }
    return best;
}

module.exports = {
    profileFor, candidateModels, pacificDay, nextPacificMidnight, usage, recordRequest,
    rankModels, classifyFailure, retryDelayMs, recordFailure, recordSuccess,
    overloadedTiers, estimateTokens, soonestFree,
    FALLBACK_MODEL_IDS, KNOWN_LIMITS, TIER_OVERLOAD_LIMIT
};
