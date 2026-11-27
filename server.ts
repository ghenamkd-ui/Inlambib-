import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { app, hashToken, setRealtimeBridge } from './server-app.ts';
import { dbAll, dbGet, ensureDbReady, IS_VERCEL } from './server-db.ts';

export { app };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const onlineSockets = new Map<string, Set<WebSocket>>();

function isUserOnline(userId: string): boolean {
  const set = onlineSockets.get(userId);
  return Boolean(set && set.size > 0);
}

function sendToUser(userId: string, event: unknown): void {
  const set = onlineSockets.get(userId);
  if (!set) return;
  const payload = JSON.stringify(event);
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function broadcastPresence(userId: string, online: boolean): void {
  const payload = JSON.stringify({ type: 'presence:update', userId, online });
  for (const [, set] of onlineSockets) {
    for (const ws of set) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
}

function broadcastAll(event: unknown): void {
  const payload = JSON.stringify(event);
  for (const [, set] of onlineSockets) {
    for (const ws of set) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }
}

async function sendToGroupMembers(
  groupId: string,
  event: unknown,
  excludeUserId?: string
): Promise<void> {
  const members = await dbAll<{ user_id: string }>(
    'SELECT user_id FROM chat_group_members WHERE group_id = ?',
    groupId
  );
  for (const m of members) {
    if (excludeUserId && m.user_id === excludeUserId) continue;
    sendToUser(m.user_id, event);
  }
}

setRealtimeBridge({
  isUserOnline,
  sendToUser,
  broadcastAll,
});

async function startServer() {
  await ensureDbReady();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'المسار غير موجود.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    let authedUserId: string | null = null;

    const authTimeout = setTimeout(() => {
      if (!authedUserId) {
        ws.close(4001, 'Auth timeout');
      }
    }, 8000);

    ws.on('message', (raw) => {
      void (async () => {
        try {
          const data = JSON.parse(raw.toString()) as {
            type?: string;
            token?: string;
            peerId?: string;
            groupId?: string;
            isTyping?: boolean;
          };

          if (data.type === 'auth' && typeof data.token === 'string') {
            const tokenHash = hashToken(data.token.trim());
            const session = await dbGet<{ user_id: string; expires_at: number }>(
              'SELECT user_id, expires_at FROM sessions WHERE token_hash = ?',
              tokenHash
            );

            if (!session || Number(session.expires_at) < Date.now()) {
              ws.close(4003, 'Invalid session');
              return;
            }

            clearTimeout(authTimeout);
            authedUserId = session.user_id;

            let userSet = onlineSockets.get(authedUserId);
            const wasOffline = !userSet || userSet.size === 0;
            if (!userSet) {
              userSet = new Set<WebSocket>();
              onlineSockets.set(authedUserId, userSet);
            }
            userSet.add(ws);

            ws.send(JSON.stringify({ type: 'auth:ok', userId: authedUserId }));
            if (wasOffline) {
              broadcastPresence(authedUserId, true);
            }
            return;
          }

          if (!authedUserId) return;

          if (data.type === 'chat:typing' && typeof data.peerId === 'string') {
            sendToUser(data.peerId, {
              type: 'chat:typing',
              fromUserId: authedUserId,
              isTyping: Boolean(data.isTyping),
            });
          } else if (data.type === 'group:typing' && typeof data.groupId === 'string') {
            const member = await dbGet<{ username: string }>(
              `SELECT u.username
               FROM chat_group_members gm
               JOIN users u ON u.id = gm.user_id
               WHERE gm.group_id = ? AND gm.user_id = ?`,
              data.groupId,
              authedUserId
            );
            if (member) {
              await sendToGroupMembers(
                data.groupId,
                {
                  type: 'group:typing',
                  groupId: data.groupId,
                  fromUserId: authedUserId,
                  fromUsername: member.username,
                  isTyping: Boolean(data.isTyping),
                },
                authedUserId
              );
            }
          }
        } catch {
          // Ignore malformed socket payloads
        }
      })();
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (!authedUserId) return;
      const set = onlineSockets.get(authedUserId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          onlineSockets.delete(authedUserId);
          broadcastPresence(authedUserId, false);
        }
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`inlambib server running on http://0.0.0.0:${PORT}`);
  });
}

if (!IS_VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
