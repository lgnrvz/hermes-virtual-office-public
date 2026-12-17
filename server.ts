import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import dotenv from 'dotenv';
import { OfficeStateStore } from './server/hermesBridge';
import { processHermesWebhookPayload } from './server/hermesDelegationAdapter';
import { findTaskDetail, listTasks, loadTasksSnapshot, sendTaskDownload } from './server/taskStore';
import type { SyncPayload, WsServerMessage } from './src/types/hermes';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 8802);
// Loopback by default: the office has no authentication. Set HOST=0.0.0.0 to
// reach it from other devices on your LAN or tailnet.
const HOST = process.env.HOST || '127.0.0.1';
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const store = new OfficeStateStore();

  // Seed the live store from the bridge's shared task snapshot (if present) so
  // the office renders immediately after a restart, before the next bridge tick.
  const seeded = loadTasksSnapshot();
  if (seeded) {
    store.applySync({
      now: seeded.now || undefined,
      roster: seeded.roster,
      tasks: seeded.tasks,
      totals: seeded.totals,
      usd_php: seeded.usd_php ?? undefined,
      main_chat: seeded.main_chat,
      boss: seeded.boss,
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    if (reqUrl.startsWith('/ws')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (isProduction) {
      socket.destroy();
    }
  });

  const broadcast = (msg: WsServerMessage) => {
    const serialized = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  };

  store.subscribe((snapshot, log, lastEvent) => {
    broadcast({
      type: 'event',
      payload: { snapshot, log, lastEvent },
    });
  });

  wss.on('connection', (ws) => {
    const initial: WsServerMessage = {
      type: 'snapshot',
      payload: store.getSnapshot(),
    };
    ws.send(JSON.stringify(initial));
  });

  // Health & current authoritative office state
  app.get('/api/health', (_req, res) => {
    const snap = store.getSnapshot();
    const boss = snap.agents.find((a) => a.isOrchestrator) || null;
    res.json({
      ok: true,
      mode: 'live',
      hermesConnected: snap.hermesConnected,
      activeAgents: snap.agents.length,
      roster: snap.roster.length,
      activeTasks: snap.activeTasks.length,
      tasks: snap.totals.tasks,
      tokens: snap.totals.tokens,
      costUsd: snap.totals.cost,
      usdPhp: snap.usdPhp ? snap.usdPhp.rate : null,
      mainChatActive: snap.mainChatActive ?? false,
      mainChatLastAt: snap.mainChatLastAt ?? null,
      mainChatWindow: snap.mainChatWindow ?? null,
      mainChatTurnState: snap.mainChatTurnState ?? null,
      mainChatTurnSource: snap.mainChatTurnSource ?? null,
      mainChatDbActive: snap.mainChatDbActive ?? false,
      mainChatGatewayActive: snap.mainChatGatewayActive ?? false,
      mainChatGatewayActiveAgents: snap.mainChatGatewayActiveAgents ?? null,
      mainChatGatewaySource: snap.mainChatGatewaySource ?? null,
      mainChatGatewayState: snap.mainChatGatewayState ?? null,
      bossBusy: snap.bossBusy ?? false,
      bossStatus: boss ? boss.status : null,
      bossActivity: boss ? boss.currentTask : null,
    });
  });

  app.get('/api/hermes/state', (_req, res) => {
    res.json(store.getSnapshot());
  });

  // Task list for Active Tasks / Task History tabs
  app.get('/api/tasks', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(listTasks());
  });

  // Full task detail for the task-viewer modal
  app.get('/api/task', (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    const detail = findTaskDetail(id);
    if (!detail) {
      res.status(404).json({ error: 'task not found' });
      return;
    }
    const snap = loadTasksSnapshot();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...detail, usd_php: snap?.usd_php ?? null });
  });

  // Task-scoped file download (whitelist re-validated against the task)
  app.get('/api/download', (req, res) => {
    sendTaskDownload(req, res);
  });

  // Live Hermes lifecycle events pushed by the standalone bridge
  const handleHermesEvent = (req: express.Request, res: express.Response) => {
    const processed = processHermesWebhookPayload(store, req.body, 'event');
    if (processed === 0) {
      res.status(400).json({
        ok: false,
        error: 'Invalid Hermes event payload. Provide event/type and session_id/agent_id.',
      });
      return;
    }
    res.json({ ok: true, processed });
  };

  // High-level Hermes task delegation (single or batch delegate_tool calls)
  const handleHermesDelegate = (req: express.Request, res: express.Response) => {
    const processed = processHermesWebhookPayload(store, req.body, 'delegate');
    if (processed === 0) {
      res.status(400).json({
        ok: false,
        error: 'Invalid delegation payload. Provide subagent_id/session_id or delegations array.',
      });
      return;
    }
    res.json({ ok: true, processed });
  };

  // Roster / task / totals snapshot pushed by the bridge every tick
  const handleHermesSync = (req: express.Request, res: express.Response) => {
    const payload = req.body as SyncPayload;
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({ ok: false, error: 'Invalid sync payload.' });
      return;
    }
    store.applySync(payload);
    res.json({ ok: true });
  };

  app.post('/api/hermes/hook', handleHermesEvent);
  app.post('/api/hermes/delegate', handleHermesDelegate);
  app.post('/api/hermes/sync', handleHermesSync);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');

    // PWA assets: explicit routes so the SPA catch-all never swallows them and
    // so the service worker + manifest are always revalidated (no stale shell).
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.sendFile(path.join(distDir, 'sw.js'));
    });
    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.sendFile(path.join(distDir, 'manifest.webmanifest'));
    });
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.startsWith(path.join(distDir, 'assets'))) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, HOST, () => {
    const shownHost = HOST === '0.0.0.0' || HOST === '::' ? 'localhost' : HOST;
    console.log(`Hermes Pixel Office listening on http://${shownHost}:${PORT} (bound ${HOST}, live mode)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Hermes Pixel Office server:', err);
  process.exit(1);
});
