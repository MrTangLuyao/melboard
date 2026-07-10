const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT || 3002);
const HOST = process.env.HOST || '127.0.0.1';
const BACKEND_API = process.env.PLANA_BACKEND_API || 'http://127.0.0.1:8000/api';
const FRONTEND_URL = process.env.PLANA_FRONTEND_URL || 'http://127.0.0.1:3001';

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use('/vendor/bootstrap', express.static(path.join(__dirname, 'node_modules', 'bootstrap', 'dist')));
app.get('/config.js', (_req, res) => {
  res.type('application/javascript').send(
    `window.PLANA_LOGIN_CONFIG=${JSON.stringify({ frontendUrl: FRONTEND_URL })};`,
  );
});
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/:endpoint', async (req, res) => {
  try {
    const upstream = await fetch(`${BACKEND_API}/${req.params.endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    const text = await upstream.text();
    res.status(upstream.status);
    res.type(upstream.headers.get('content-type') || 'application/json');
    res.send(text);
  } catch (error) {
    res.status(502).json({ error: `真实后端不可用：${error.message}` });
  }
});

app.listen(PORT, HOST, () => {
  console.log(`Plan A login pages running at http://${HOST}:${PORT}`);
  console.log(`Auth API proxied to ${BACKEND_API}`);
});
