// Vercel serverless entry: every /api/* request lands here (see vercel.json).
module.exports = require('../game-server.js').app;
