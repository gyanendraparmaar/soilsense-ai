require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const predictRoutes = require('./routes/predict');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// API routes
app.use('/api', predictRoutes);

// Fallback to index.html
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`🌱 SoilSense AI server running on http://localhost:${PORT}`);
});
