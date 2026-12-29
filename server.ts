import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { getDb, seedDatabaseIfEmpty } from './server/db.ts';
import apiRouter, { ensureInitialModelsAndPredictions } from './server/routes.ts';
import { authRouter, requireAuth } from './server/auth.ts';

async function startServer() {
  // Initialize SQLite database, seed demo records if empty, and train initial real ML models
  getDb();
  seedDatabaseIfEmpty(false);
  ensureInitialModelsAndPredictions();

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Public health check and authentication endpoints
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', database: 'sqlite', timestamp: new Date().toISOString() });
  });
  app.use('/api/auth', authRouter);

  // Mount protected REST API
  app.use('/api', requireAuth, apiRouter);

  // API error handler
  app.use('/api', (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Workshop Machine Failure Forecaster (ML-10) running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
