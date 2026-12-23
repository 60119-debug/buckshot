import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { MultiplayerManager } from './server/multiplayer.ts';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  fs.existsSync(path.join(__dirname, 'index.html'));

async function bootstrap() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 4096,
  });

  const multiplayer = new MultiplayerManager(wss);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: multiplayer.getRoomCount() });
  });

  if (IS_PROD) {
    // Support both bundled dist/server.mjs and direct node server.ts layouts
    const candidateDist = fs.existsSync(path.join(__dirname, 'index.html'))
      ? __dirname
      : path.resolve(__dirname, 'dist');
    const distDir = path.resolve(candidateDist);
    const indexHtml = path.join(distDir, 'index.html');

    app.use(express.static(distDir, { index: false }));

    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const requested = path.resolve(distDir, `.${req.path}`);
      if (requested.startsWith(distDir + path.sep) && fs.existsSync(requested) && fs.statSync(requested).isFile()) {
        res.sendFile(requested);
        return;
      }
      res.sendFile(indexHtml);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, HOST, () => {
    console.log(`Buckshot Roulette server running on http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'dev'})`);
  });

  const shutdown = () => {
    multiplayer.dispose();
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
