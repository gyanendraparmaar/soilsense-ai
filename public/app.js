/**
 * SoilSense AI — Chat Controller (Bilingual: English + Hindi)
 * Manages conversation flow, API calls, and farmer-friendly result rendering
 */

const API_BASE = window.location.origin;

// State
let questions = [];
let currentQuestionIndex = 0;
let answers = {};
let lastReportData = null; // stores prediction + geminiAnalysis for PDF
let sessionStart = Date.now(); // used to report time-on-task in the feedback form

// DOM Elements
const chatMessages = document.getElementById('chatMessages');
const typingIndicator = document.getElementById('typingIndicator');
const restartBtn = document.getElementById('restartBtn');

// =====================================
// Initialization
// =====================================

async function init() {
  showTyping('Loading questions / सवाल लोड हो रहे हैं...');
  try {
    const res = await fetch(`${API_BASE}/api/questions`);
    const data = await res.json();
    if (data.success) {
      questions = data.questions;
      hideTyping();
      addBotMessage(
        "🌱 Welcome to SoilSense AI! Let's analyze your soil.",
        "🌱 SoilSense AI में आपका स्वागत है! चलिए आपकी मिट्टी की जाँच करते हैं।"
      );
      setTimeout(() => showQuestion(0), 600);
    }
  } catch (err) {
    hideTyping();
    addBotMessage(
      '⚠️ Could not load questions. Please refresh.',
      '⚠️ सवाल लोड नहीं हो पाए। कृपया पेज रिफ्रेश करें।'
    );
    console.error('Init error:', err);
  }
}

// =====================================
// Question Flow
// =====================================

function showQuestion(index) {
  if (index >= questions.length) {
    getPrediction();
    return;
  }

  const q = questions[index];
  addBotMessage(q.text, q.textHi || '');

  const optionsDiv = document.createElement('div');
  optionsDiv.className = 'message bot';
  optionsDiv.innerHTML = `
    <div class="message-avatar">🌱</div>
    <div class="message-content">
      <div class="options-grid">
        ${q.options.map(opt => `
          <button class="option-btn" data-value="${opt.value}" data-question="${q.id}">
            <span class="option-label">${opt.label}</span>
            ${opt.labelHi ? `<span class="option-label-hi">${opt.labelHi}</span>` : ''}
          </button>
        `).join('')}
      </div>
    </div>
  `;

  chatMessages.appendChild(optionsDiv);
  scrollToBottom();

  optionsDiv.querySelectorAll('.option-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const value = btn.dataset.value;
      const questionId = btn.dataset.question;
      answers[questionId] = value;

      // Show user's choice
      const labelEn = btn.querySelector('.option-label').textContent;
      const labelHi = btn.querySelector('.option-label-hi');
      addUserMessage(labelEn + (labelHi ? '  ' + labelHi.textContent : ''));

      // Disable all buttons
      optionsDiv.querySelectorAll('.option-btn').forEach(b => {
        b.disabled = true;
        if (b !== btn) b.classList.add('not-selected');
      });
      btn.classList.add('selected');

      currentQuestionIndex = index + 1;
      setTimeout(() => showQuestion(currentQuestionIndex), 400);
    });
  });
}

// =====================================
// Messages
// =====================================

function addBotMessage(textEn, textHi) {
  const div = document.createElement('div');
  div.className = 'message bot';
  div.innerHTML = `
    <div class="message-avatar">🌱</div>
    <div class="message-content">
      <p>${textEn}</p>
      ${textHi ? `<p class="hindi-text">${textHi}</p>` : ''}
    </div>
  `;
  chatMessages.appendChild(div);
  scrollToBottom();
}

function addUserMessage(text) {
  const div = document.createElement('div');
  div.className = 'message user';
  div.innerHTML = `
    <div class="message-content"><p>${text}</p></div>
    <div class="message-avatar">👤</div>
  `;
  chatMessages.appendChild(div);
  scrollToBottom();
}

// =====================================
// Prediction
// =====================================

async function getPrediction() {
  showTyping('Analyzing your soil conditions / मिट्टी की जाँच हो रही है...');
  try {
    const res = await fetch(`${API_BASE}/api/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers }),
    });
    const data = await res.json();
    hideTyping();

    if (data.success) {
      renderResults(data.prediction, data.geminiAnalysis, data.geminiSuccess);
    } else {
      addBotMessage(
        `⚠️ ${data.error || 'Something went wrong. Please try again.'}`,
        '⚠️ कुछ गड़बड़ हुई। कृपया दोबारा कोशिश करें।'
      );
    }
  } catch (err) {
    hideTyping();
    addBotMessage(
      '⚠️ Network error. Please check your connection and try again.',
      '⚠️ इंटरनेट की समस्या। कृपया कनेक्शन जाँचें और दोबारा कोशिश करें।'
    );
    console.error('Prediction error:', err);
  }
}

// =====================================
// Results Rendering (Bilingual & Farmer-Friendly)
// =====================================

// Escape text before it is put into innerHTML (AI text is never trusted as HTML)
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Deep-copy an object with every string escaped
function escapeDeep(value) {
  if (typeof value === 'string') return escapeHtml(value);
  if (Array.isArray(value)) return value.map(escapeDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = escapeDeep(value[k]);
    return out;
  }
  return value;
}

function renderResults(rawPrediction, rawGeminiAnalysis, geminiSuccess) {
  // Store raw data for PDF generation (jsPDF writes plain text, not HTML)
  lastReportData = { prediction: rawPrediction, geminiAnalysis: rawGeminiAnalysis, geminiSuccess };
  const prediction = escapeDeep(rawPrediction);
  const geminiAnalysis = escapeDeep(rawGeminiAnalysis || {});

  const resultsDiv = document.createElement('div');
  resultsDiv.className = 'message bot';

  const erosionClass = prediction.erosionRisk.toLowerCase();
  const ga = geminiAnalysis; // shorthand

  // Build crop recommendations HTML
  let cropHTML = '';
  if (ga.topCropRecommendations && ga.topCropRecommendations.length > 0) {
    cropHTML = ga.topCropRecommendations.map(c => `
      <div class="crop-rec">
        <div class="crop-rec-header">
          <span class="crop-rec-name">🌾 ${c.crop}${c.cropHi ? ' / ' + c.cropHi : ''}</span>
        </div>
        <div class="crop-rec-body">
          <span class="crop-rec-reason">${c.reason}</span>
          ${c.reasonHi ? `<span class="crop-rec-reason hindi-text">${c.reasonHi}</span>` : ''}
        </div>
      </div>
    `).join('');
  } else if (prediction.recommendedCropsBilingual) {
    cropHTML = `<div class="crop-tags">${prediction.recommendedCropsBilingual.map(c =>
      `<span class="crop-tag">🌾 ${c.en} / ${c.hi}</span>`
    ).join('')}</div>`;
  }

  // Build tips HTML
  let tipsHTML = '';
  if (ga.soilImprovementTips) {
    const tipsHi = ga.soilImprovementTipsHi || [];
    tipsHTML = ga.soilImprovementTips.map((tip, i) => `
          <li>
            <div>${tip}</div>
            ${tipsHi[i] ? `<div class="hindi-text">${tipsHi[i]}</div>` : ''}
          </li>
        `).join('');
  }

  // Nutrient level indicator
  function nutrientIcon(val) {
    if (val >= 70) return '🟢';
    if (val >= 40) return '🟡';
    return '🔴';
  }

  resultsDiv.innerHTML = `
    <div class="message-avatar">🌱</div>
    <div class="message-content">
      <div class="results-container">
        <!-- Header -->
        <div class="result-header">
          <span class="icon">🔬</span>
          <div>
            <h2>Soil Analysis Report</h2>
            <span class="result-header-hi">मिट्टी जाँच रिपोर्ट</span>
          </div>
          ${geminiSuccess ? '<span class="gemini-badge">✨ Gemini AI (checked)</span>' : '<span class="gemini-badge">📋 Standard advice</span>'}
        </div>

        <!-- Screening notice and caveats (always shown) -->
        <div class="result-section caveat-box" role="note">
          <h3>⚠️ Please read / कृपया ध्यान दें</h3>
          <ul class="tips-list">
            ${(prediction.caveats || []).map(c => `
              <li>
                <div>${c.en}</div>
                <div class="hindi-text">${c.hi}</div>
              </li>`).join('')}
          </ul>
        </div>

        <!-- Soil Type -->
        <div class="soil-type-card">
          <div class="soil-type-badge">🏷️ ${prediction.soilType}</div>
          <div class="soil-type-badge-hi">${prediction.soilTypeHi || ''}</div>
          <p class="soil-desc">${prediction.soilDescription}</p>
          ${prediction.soilDescriptionHi ? `<p class="soil-desc hindi-text">${prediction.soilDescriptionHi}</p>` : ''}
        </div>

        <!-- AI Analysis -->
        ${ga.detailedAnalysis ? `
        <div class="result-section">
          <h3>🤖 ${geminiSuccess ? 'AI Analysis / AI विश्लेषण' : 'Analysis / विश्लेषण'}</h3>
          <p>${ga.detailedAnalysis}</p>
          ${ga.detailedAnalysisHi ? `<p class="hindi-text">${ga.detailedAnalysisHi}</p>` : ''}
        </div>
        ` : ''}

        <!-- pH -->
        <div class="result-section">
          <h3>⚗️ Soil pH / मिट्टी का pH</h3>
          <div class="ph-display">
            <span class="ph-value">${prediction.pH.min} – ${prediction.pH.max}</span>
            <div class="ph-labels">
              <span class="ph-label">${prediction.pH.label}</span>
              ${prediction.pH.labelHi ? `<span class="ph-label hindi-text">${prediction.pH.labelHi}</span>` : ''}
            </div>
          </div>
        </div>

        <!-- Nutrients -->
        <div class="result-section">
          <h3>🧪 Relative Nutrient Index (N-P-K) / पोषक तत्व सूचकांक</h3>
          <p class="index-note"><strong>Relative index, not a lab value. Not %. Not kg/ha. Do not use for fertilizer doses.</strong><br><span class="hindi-text">यह सापेक्ष सूचकांक है, लैब की माप नहीं। प्रतिशत या किलो/हेक्टेयर नहीं। इससे खाद की मात्रा तय न करें।</span></p>
          ${ga.nutrientInsights ? `<p style="margin-bottom:8px;">${ga.nutrientInsights}</p>` : ''}
          ${ga.nutrientInsightsHi ? `<p class="hindi-text" style="margin-bottom:10px;">${ga.nutrientInsightsHi}</p>` : ''}
          <div class="nutrient-bars">
            <div class="nutrient-bar">
              <span class="nutrient-label">${nutrientIcon(prediction.nutrients.nitrogen)} Nitrogen (N) / नाइट्रोजन</span>
              <div class="bar-track">
                <div class="bar-fill nitrogen" style="width: 0%" data-target="${prediction.nutrients.nitrogen}"></div>
              </div>
              <span class="nutrient-value">${prediction.nutrients.nitrogen}/100</span>
              <span class="nutrient-level-hi">${prediction.nutrients.nitrogenLabel ? prediction.nutrients.nitrogenLabel.hi : ''}</span>
            </div>
            <div class="nutrient-bar">
              <span class="nutrient-label">${nutrientIcon(prediction.nutrients.phosphorus)} Phosphorus (P) / फॉस्फोरस</span>
              <div class="bar-track">
                <div class="bar-fill phosphorus" style="width: 0%" data-target="${prediction.nutrients.phosphorus}"></div>
              </div>
              <span class="nutrient-value">${prediction.nutrients.phosphorus}/100</span>
              <span class="nutrient-level-hi">${prediction.nutrients.phosphorusLabel ? prediction.nutrients.phosphorusLabel.hi : ''}</span>
            </div>
            <div class="nutrient-bar">
              <span class="nutrient-label">${nutrientIcon(prediction.nutrients.potassium)} Potassium (K) / पोटैशियम</span>
              <div class="bar-track">
                <div class="bar-fill potassium" style="width: 0%" data-target="${prediction.nutrients.potassium}"></div>
              </div>
              <span class="nutrient-value">${prediction.nutrients.potassium}/100</span>
              <span class="nutrient-level-hi">${prediction.nutrients.potassiumLabel ? prediction.nutrients.potassiumLabel.hi : ''}</span>
            </div>
          </div>
        </div>

        <!-- Organic Carbon (screening class, SHC scale) -->
        ${prediction.organicCarbon ? `
        <div class="result-section">
          <h3>🌿 Organic Carbon (OC) / जैविक कार्बन</h3>
          <p class="index-note"><strong>Screening estimate from your answers, not a lab value. Shown on the Soil Health Card organic carbon scale.</strong><br><span class="hindi-text">यह आपके जवाबों से बना अनुमान है, लैब की माप नहीं। मृदा स्वास्थ्य कार्ड के जैविक कार्बन पैमाने पर दिखाया गया है।</span></p>
          <div class="risk-badges">
            <div class="risk-badge-card ${({ Low: 'high', Medium: 'medium', High: 'low' })[prediction.organicCarbon.class]}">
              <span class="risk-icon">🌿</span>
              <div>
                <span class="risk-title">ORGANIC CARBON / जैविक कार्बन</span>
                <span class="risk-value">${prediction.organicCarbon.class}</span>
                <span class="risk-value-hi">${prediction.organicCarbon.classHi || ''}</span>
              </div>
            </div>
            <div class="risk-badge-card ${({ Low: 'high', Medium: 'medium', High: 'low' })[prediction.organicCarbon.class]}">
              <span class="risk-icon">📏</span>
              <div>
                <span class="risk-title">RANGE / सीमा (% OC)</span>
                <span class="risk-value">${prediction.organicCarbon.range} %</span>
                <span class="risk-value-hi">Low 0.0–0.5 · Medium 0.5–0.75 · High 0.75–1.0</span>
              </div>
            </div>
          </div>
        </div>` : ''}

        <!-- Risk Assessment -->
        <div class="result-section">
          <h3>⚠️ Risk / ज़मीन का जोखिम</h3>
          ${ga.erosionAnalysis ? `<p style="margin-bottom:8px;">${ga.erosionAnalysis}</p>` : ''}
          ${ga.erosionAnalysisHi ? `<p class="hindi-text" style="margin-bottom:10px;">${ga.erosionAnalysisHi}</p>` : ''}
          <div class="risk-badges">
            <div class="risk-badge-card ${erosionClass}">
              <span class="risk-icon">🌊</span>
              <div>
                <span class="risk-title">Erosion / मिट्टी कटाव</span>
                <span class="risk-value">${prediction.erosionRisk}</span>
                <span class="risk-value-hi">${prediction.erosionRiskHi || ''}</span>
              </div>
            </div>
            <div class="risk-badge-card ${prediction.waterRetention === 'High' ? 'low' : prediction.waterRetention === 'Low' ? 'high' : 'medium'}">
              <span class="risk-icon">💧</span>
              <div>
                <span class="risk-title">Water Retention / पानी रोकने की क्षमता</span>
                <span class="risk-value">${prediction.waterRetention}</span>
                <span class="risk-value-hi">${prediction.waterRetentionHi || ''}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- Crop Recommendations -->
        <div class="result-section">
          <h3>🌾 Recommended Crops / कौन-सी फसल बोएँ</h3>
          ${cropHTML}
        </div>

        <!-- Improvement Tips -->
        ${tipsHTML ? `
        <div class="result-section">
          <h3>💡 Tips / मिट्टी सुधार के उपाय</h3>
          <ul class="tips-list">${tipsHTML}</ul>
        </div>
        ` : ''}

        <!-- Seasonal Advice -->
        ${ga.seasonalAdvice ? `
        <div class="result-section">
          <h3>📅 Seasonal Advice / मौसमी सलाह</h3>
          <div class="seasonal-card">
            <p>${ga.seasonalAdvice}</p>
            ${ga.seasonalAdviceHi ? `<p class="hindi-text">${ga.seasonalAdviceHi}</p>` : ''}
          </div>
        </div>
        ` : ''}

        <!-- Download PDF Button -->
        <div class="download-section">
          <button class="download-btn" onclick="downloadReport()">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="7,10 12,15 17,10"></polyline>
              <line x1="12" y1="15" x2="12" y2="3"></line>
            </svg>
            <span>Download Report (PDF)<br><span class="download-hi">रिपोर्ट डाउनलोड करें</span></span>
          </button>
        </div>
      </div>
    </div>
  `;

  chatMessages.appendChild(resultsDiv);
  if (typeof renderExtras === 'function') renderExtras(resultsDiv, rawPrediction);
  scrollToBottom();

  // Animate nutrient bars after render
  setTimeout(() => {
    document.querySelectorAll('.bar-fill').forEach(bar => {
      const target = bar.getAttribute('data-target');
      bar.style.width = target + '%';
    });
  }, 200);
}

// =====================================
// PDF Download (jsPDF direct text rendering)
// =====================================

function downloadReport() {
  if (!lastReportData) return;

  const btn = document.querySelector('.download-btn');
  const originalBtnText = btn.innerHTML;
  btn.innerHTML = '⏳ Generating PDF...';
  btn.disabled = true;

  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const { prediction: p, geminiAnalysis: ga, geminiSuccess } = lastReportData;
    const dateStr = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 15;
    const contentWidth = pageWidth - margin * 2;
    let y = margin;

    function checkPage(needed) {
      if (y + needed > pageHeight - 15) {
        doc.addPage();
        y = margin;
      }
    }

    function sectionHeading(text) {
      checkPage(14);
      doc.setFillColor(240, 253, 244);
      doc.rect(margin, y, contentWidth, 8, 'F');
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(22, 101, 52);
      doc.text(text, margin + 3, y + 5.5);
      y += 11;
    }

    function bodyText(text, color, fontSize) {
      if (!text) return;
      doc.setFontSize(fontSize || 9);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...(color || [51, 51, 51]));
      const lines = doc.splitTextToSize(text, contentWidth - 6);
      for (let i = 0; i < lines.length; i++) {
        checkPage(5);
        doc.text(lines[i], margin + 3, y);
        y += 4;
      }
      y += 2;
    }

    // ====== HEADER ======
    doc.setFillColor(22, 101, 52);
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(255, 255, 255);
    doc.text('SoilSense AI', pageWidth / 2, 12, { align: 'center' });
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text('Soil Analysis Report', pageWidth / 2, 18, { align: 'center' });
    doc.setFontSize(7);
    doc.setTextColor(187, 247, 208);
    doc.text('Date: ' + dateStr + (geminiSuccess ? '  |  Text by Gemini AI (checked)' : '  |  Standard advice'), pageWidth / 2, 23, { align: 'center' });
    y = 35;

    // ====== SCREENING NOTICE ======
    const noticeLines = (p.caveats || []).flatMap(c => doc.splitTextToSize('- ' + c.en, contentWidth - 10));
    const noticeH = noticeLines.length * 3.6 + 8;
    doc.setFillColor(254, 242, 242);
    doc.roundedRect(margin, y, contentWidth, noticeH, 2, 2, 'F');
    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(153, 27, 27);
    doc.text('SCREENING ESTIMATE - NOT A LABORATORY SOIL TEST', margin + 5, y + 4.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 51, 51);
    doc.text(noticeLines, margin + 5, y + 8.5);
    y += noticeH + 4;

    // ====== SOIL TYPE ======
    doc.setFillColor(240, 253, 244);
    doc.roundedRect(margin, y, contentWidth, 18, 3, 3, 'F');
    doc.setDrawColor(187, 247, 208);
    doc.roundedRect(margin, y, contentWidth, 18, 3, 3, 'S');
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(22, 101, 52);
    doc.text(p.soilType, margin + 5, y + 7);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 51, 51);
    const descLines = doc.splitTextToSize(p.soilDescription || '', contentWidth - 10);
    doc.text(descLines.slice(0, 2), margin + 5, y + 12);
    y += 22;

    // ====== AI ANALYSIS ======
    if (ga.detailedAnalysis) {
      sectionHeading(geminiSuccess ? 'AI ANALYSIS' : 'ANALYSIS');
      bodyText(ga.detailedAnalysis);
    }

    // ====== pH ======
    sectionHeading('SOIL pH');
    checkPage(12);
    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(22, 101, 52);
    doc.text(p.pH.min + ' - ' + p.pH.max, margin + 3, y + 2);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 51, 51);
    doc.text(p.pH.label, margin + 30, y + 2);
    y += 8;

    // ====== NUTRIENTS ======
    sectionHeading('RELATIVE NUTRIENT INDEX (N-P-K) - NOT %, NOT KG/HA');
    if (ga.nutrientInsights) bodyText(ga.nutrientInsights);

    const nutrients = [
      { name: 'Nitrogen (N)', val: p.nutrients.nitrogen, fill: [34, 197, 94] },
      { name: 'Phosphorus (P)', val: p.nutrients.phosphorus, fill: [245, 158, 11] },
      { name: 'Potassium (K)', val: p.nutrients.potassium, fill: [139, 92, 246] },
    ];

    nutrients.forEach(n => {
      checkPage(9);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 51, 51);
      doc.text(n.name, margin + 3, y + 3);
      const barX = margin + 40;
      const barW = contentWidth - 70;
      doc.setFillColor(229, 231, 235);
      doc.roundedRect(barX, y, barW, 4, 2, 2, 'F');
      const fillW = barW * n.val / 100;
      if (fillW > 0) {
        doc.setFillColor(...n.fill);
        doc.roundedRect(barX, y, Math.max(fillW, 4), 4, 2, 2, 'F');
      }
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      const lvl = n.val >= 70 ? 'High' : n.val >= 40 ? 'Medium' : 'Low';
      doc.setTextColor(...n.fill);
      doc.text(n.val + '/100 (' + lvl + ')', margin + contentWidth - 27, y + 3);
      y += 8;
    });
    y += 2;

    // ====== ORGANIC CARBON ======
    if (p.organicCarbon) {
      sectionHeading('ORGANIC CARBON (OC) - SCREENING ESTIMATE, SHC SCALE');
      checkPage(16);
      const ocColor = p.organicCarbon.class === 'Low' ? [220, 38, 38] : p.organicCarbon.class === 'Medium' ? [202, 138, 4] : [22, 163, 74];
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...ocColor);
      doc.text(p.organicCarbon.class + '  (' + p.organicCarbon.range.replace('–', '-') + ' % OC)', margin + 3, y + 4);
      y += 9;
      bodyText('Scale: Low 0.0-0.5 %, Medium 0.5-0.75 %, High 0.75-1.0 %. This class is estimated from your answers; it is not a measured value. Get a Soil Health Card test for the real organic carbon.', [85, 85, 85], 8);
      y += 2;
    }

    // ====== RISK ======
    sectionHeading('RISK ASSESSMENT');
    if (ga.erosionAnalysis) bodyText(ga.erosionAnalysis);

    checkPage(18);
    const cardW = (contentWidth - 6) / 2;
    doc.setFillColor(249, 250, 251);
    doc.roundedRect(margin, y, cardW, 14, 2, 2, 'F');
    doc.setDrawColor(229, 231, 235);
    doc.roundedRect(margin, y, cardW, 14, 2, 2, 'S');
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(102, 102, 102);
    doc.text('EROSION RISK', margin + 3, y + 4);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    const erosionColor = p.erosionRisk === 'High' ? [220, 38, 38] : p.erosionRisk === 'Medium' ? [202, 138, 4] : [22, 163, 74];
    doc.setTextColor(...erosionColor);
    doc.text(p.erosionRisk, margin + 3, y + 10);

    const c2x = margin + cardW + 6;
    doc.setFillColor(249, 250, 251);
    doc.roundedRect(c2x, y, cardW, 14, 2, 2, 'F');
    doc.setDrawColor(229, 231, 235);
    doc.roundedRect(c2x, y, cardW, 14, 2, 2, 'S');
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(102, 102, 102);
    doc.text('WATER RETENTION', c2x + 3, y + 4);
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    const wrColor = p.waterRetention === 'High' ? [22, 163, 74] : p.waterRetention === 'Low' ? [220, 38, 38] : [202, 138, 4];
    doc.setTextColor(...wrColor);
    doc.text(p.waterRetention, c2x + 3, y + 10);
    y += 18;

    // ====== CROPS ======
    sectionHeading('RECOMMENDED CROPS');
    if (ga.topCropRecommendations && ga.topCropRecommendations.length > 0) {
      ga.topCropRecommendations.forEach((c, i) => {
        checkPage(12);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(22, 101, 52);
        doc.text((i + 1) + '. ' + c.crop, margin + 3, y);
        y += 4;
        if (c.reason) bodyText('   ' + c.reason);
      });
    } else if (p.recommendedCropsBilingual) {
      p.recommendedCropsBilingual.forEach((c, i) => {
        checkPage(6);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(22, 101, 52);
        doc.text((i + 1) + '. ' + c.en, margin + 3, y);
        y += 5;
      });
    }

    // ====== TIPS ======
    if (ga.soilImprovementTips && ga.soilImprovementTips.length > 0) {
      sectionHeading('SOIL IMPROVEMENT TIPS');
      ga.soilImprovementTips.forEach((tip, i) => {
        checkPage(10);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(51, 51, 51);
        doc.text((i + 1) + '.', margin + 3, y);
        doc.setFont('helvetica', 'normal');
        const tipLines = doc.splitTextToSize(tip, contentWidth - 14);
        doc.text(tipLines, margin + 8, y);
        y += tipLines.length * 3.5 + 3;
      });
    }

    // ====== SEASONAL ADVICE ======
    if (ga.seasonalAdvice) {
      sectionHeading('SEASONAL ADVICE');
      const advLines = doc.splitTextToSize(ga.seasonalAdvice, contentWidth - 10);
      const boxH = advLines.length * 4 + 8;
      checkPage(boxH);
      doc.setFillColor(254, 252, 232);
      doc.roundedRect(margin, y, contentWidth, boxH, 2, 2, 'F');
      doc.setDrawColor(253, 230, 138);
      doc.roundedRect(margin, y, contentWidth, boxH, 2, 2, 'S');
      y += 5;
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 51, 51);
      doc.text(advLines, margin + 5, y);
      y += advLines.length * 4 + 5;
    }

    // ====== FOOTER ======
    checkPage(10);
    doc.setDrawColor(229, 231, 235);
    doc.line(margin, y, pageWidth - margin, y);
    y += 5;
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(153, 153, 153);
    doc.text('Generated by SoilSense AI  |  ' + dateStr, pageWidth / 2, y, { align: 'center' });

    doc.save('SoilSense_AI_Report.pdf');
    btn.innerHTML = originalBtnText;
    btn.disabled = false;

  } catch (err) {
    console.error('PDF generation error:', err);
    alert('PDF generation failed: ' + err.message);
    btn.innerHTML = originalBtnText;
    btn.disabled = false;
  }
}

// =====================================
// Utilities
// =====================================

function showTyping(text = 'SoilSense AI सोच रहा है...') {
  typingIndicator.querySelector('.typing-text').textContent = text;
  typingIndicator.style.display = 'flex';
  scrollToBottom();
}

function hideTyping() {
  typingIndicator.style.display = 'none';
}

function scrollToBottom() {
  const chatArea = document.getElementById('chatArea');
  setTimeout(() => {
    chatArea.scrollTop = chatArea.scrollHeight;
  }, 50);
}

// Restart
restartBtn.addEventListener('click', () => {
  chatMessages.innerHTML = '';
  currentQuestionIndex = 0;
  answers = {};
  sessionStart = Date.now();
  init();
});

// Start
init();
