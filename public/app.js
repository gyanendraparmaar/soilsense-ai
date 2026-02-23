/**
 * SoilSense AI — Chat Controller (Bilingual: English + Hindi)
 * Manages conversation flow, API calls, and farmer-friendly result rendering
 */

const API_BASE = window.location.origin;

// State
let questions = [];
let currentQuestionIndex = 0;
let answers = {};

// DOM Elements
const chatMessages = document.getElementById('chatMessages');
const typingIndicator = document.getElementById('typingIndicator');
const restartBtn = document.getElementById('restartBtn');

// =====================================
// Initialization
// =====================================

async function init() {
  try {
    const res = await fetch(`${API_BASE}/api/questions`);
    const data = await res.json();
    if (data.success) {
      questions = data.questions;
      currentQuestionIndex = 0;
      answers = {};
      showQuestion(0);
    }
  } catch (err) {
    addBotMessage(
      '⚠️ Unable to connect to the server. Please refresh and try again.',
      '⚠️ सर्वर से कनेक्ट नहीं हो पाया। कृपया पेज रिफ्रेश करें।'
    );
    console.error('Init error:', err);
  }
}

// =====================================
// Chat Message Rendering
// =====================================

function addBotMessage(text, textHi = null, withOptions = null) {
  const messageDiv = document.createElement('div');
  messageDiv.className = 'message bot';

  const hindiLine = textHi ? `<div class="hindi-text">${textHi}</div>` : '';

  let optionsHTML = '';
  if (withOptions) {
    optionsHTML = `
      <div class="options-container">
        ${withOptions.map(opt =>
      `<button class="option-btn" data-value="${opt.value}" onclick="selectOption(this, '${opt.value}')">
              <span class="opt-en">${opt.label}</span>
              ${opt.labelHi ? `<span class="opt-hi">${opt.labelHi}</span>` : ''}
            </button>`
    ).join('')}
      </div>
    `;
  }

  messageDiv.innerHTML = `
    <div class="message-avatar">🌱</div>
    <div class="message-content">
      ${text}
      ${hindiLine}
      ${optionsHTML}
    </div>
  `;

  chatMessages.appendChild(messageDiv);
  scrollToBottom();
}

function addUserMessage(text) {
  const messageDiv = document.createElement('div');
  messageDiv.className = 'message user';
  messageDiv.innerHTML = `
    <div class="message-avatar">👤</div>
    <div class="message-content">${text}</div>
  `;
  chatMessages.appendChild(messageDiv);
  scrollToBottom();
}

function showQuestion(index) {
  if (index >= questions.length) return;
  const q = questions[index];
  setTimeout(() => {
    addBotMessage(q.text, q.textHi || null, q.options);
  }, index === 0 ? 300 : 600);
}

// =====================================
// User Interaction
// =====================================

function selectOption(btn, value) {
  const q = questions[currentQuestionIndex];
  answers[q.id] = value;

  // Disable all buttons in this options group
  const container = btn.closest('.options-container');
  container.querySelectorAll('.option-btn').forEach(b => {
    b.disabled = true;
    if (b === btn) b.classList.add('selected');
  });

  // Show user's choice as a message
  const selectedOpt = q.options.find(o => o.value === value);
  const selectedLabel = selectedOpt
    ? `${selectedOpt.label}${selectedOpt.labelHi ? ' / ' + selectedOpt.labelHi : ''}`
    : value;
  addUserMessage(selectedLabel);

  currentQuestionIndex++;

  if (currentQuestionIndex < questions.length) {
    showTyping();
    setTimeout(() => {
      hideTyping();
      showQuestion(currentQuestionIndex);
    }, 800);
  } else {
    // All questions answered — get prediction
    getPrediction();
  }
}

// =====================================
// Prediction
// =====================================

async function getPrediction() {
  showTyping('🔬 Analyzing soil... / मिट्टी की जाँच हो रही है...');

  try {
    const res = await fetch(`${API_BASE}/api/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers })
    });

    const data = await res.json();
    hideTyping();

    if (data.success) {
      addBotMessage(
        "✅ Analysis complete! Here are your soil conditions:",
        "✅ जाँच पूरी हुई! आपकी मिट्टी की जानकारी यहाँ है:"
      );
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

function renderResults(prediction, geminiAnalysis, geminiSuccess) {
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
          ${geminiSuccess ? '<span class="gemini-badge">✨ Gemini AI</span>' : ''}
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
          <h3>🤖 AI Analysis / AI विश्लेषण</h3>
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
          <h3>🧪 Nutrient Levels (N-P-K) / पोषक तत्व</h3>
          ${ga.nutrientInsights ? `<p style="margin-bottom:8px;">${ga.nutrientInsights}</p>` : ''}
          ${ga.nutrientInsightsHi ? `<p class="hindi-text" style="margin-bottom:10px;">${ga.nutrientInsightsHi}</p>` : ''}
          <div class="nutrient-bars">
            <div class="nutrient-bar">
              <span class="nutrient-label">${nutrientIcon(prediction.nutrients.nitrogen)} Nitrogen (N) / नाइट्रोजन</span>
              <div class="bar-track">
                <div class="bar-fill nitrogen" style="width: 0%" data-target="${prediction.nutrients.nitrogen}"></div>
              </div>
              <span class="nutrient-value">${prediction.nutrients.nitrogen}%</span>
              <span class="nutrient-level-hi">${prediction.nutrients.nitrogenLabel ? prediction.nutrients.nitrogenLabel.hi : ''}</span>
            </div>
            <div class="nutrient-bar">
              <span class="nutrient-label">${nutrientIcon(prediction.nutrients.phosphorus)} Phosphorus (P) / फॉस्फोरस</span>
              <div class="bar-track">
                <div class="bar-fill phosphorus" style="width: 0%" data-target="${prediction.nutrients.phosphorus}"></div>
              </div>
              <span class="nutrient-value">${prediction.nutrients.phosphorus}%</span>
              <span class="nutrient-level-hi">${prediction.nutrients.phosphorusLabel ? prediction.nutrients.phosphorusLabel.hi : ''}</span>
            </div>
            <div class="nutrient-bar">
              <span class="nutrient-label">${nutrientIcon(prediction.nutrients.potassium)} Potassium (K) / पोटैशियम</span>
              <div class="bar-track">
                <div class="bar-fill potassium" style="width: 0%" data-target="${prediction.nutrients.potassium}"></div>
              </div>
              <span class="nutrient-value">${prediction.nutrients.potassium}%</span>
              <span class="nutrient-level-hi">${prediction.nutrients.potassiumLabel ? prediction.nutrients.potassiumLabel.hi : ''}</span>
            </div>
          </div>
        </div>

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
      </div>
    </div>
  `;

  chatMessages.appendChild(resultsDiv);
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
  init();
});

// Start
init();
