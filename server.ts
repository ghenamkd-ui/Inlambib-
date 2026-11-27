import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'lamma.db'));
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    username_norm TEXT UNIQUE NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    password_hash TEXT,
    avatar_url TEXT,
    bio TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    caption TEXT NOT NULL,
    media_url TEXT,
    text_theme TEXT,
    location TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS post_likes (
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS post_saves (
    post_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, user_id),
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    post_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    text_content TEXT,
    media_url TEXT,
    theme TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS direct_messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    body TEXT NOT NULL,
    media_url TEXT,
    read_at INTEGER,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_dm_pair ON direct_messages(sender_id, receiver_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_dm_receiver ON direct_messages(receiver_id, read_at);
`);

// Ensure Admin profile record exists so Admin can also participate in the feed
db.prepare(
  `INSERT OR IGNORE INTO users (id, username, username_norm, role, password_hash, avatar_url, bio, created_at)
   VALUES ('admin', 'المدير', 'المدير', 'admin', NULL, NULL, 'مدير منصة inlambib', ?)`
).run(Date.now());

const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
};

const EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeUsername(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function getEnvAdminPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

function getStoredAdminHash(): string | null {
  const row = db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('admin_passcode_hash') as { value: string } | undefined;
  return row ? row.value : null;
}

function saveUploadedDataUrl(dataUrl: string, allowedKinds: 'image' | 'any'): { url: string; mediaKind: 'image' | 'video' } {
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) {
    throw new Error('صيغة الملف غير صالحة.');
  }
  const mime = match[1].toLowerCase();
  const base64Data = match[2];
  const ext = ALLOWED_MIME_EXT[mime];
  if (!ext) {
    throw new Error('نوع الملف غير مدعوم. الأنواع المسموحة: JPG, PNG, WEBP, GIF, MP4, WEBM.');
  }
  const isVideo = mime.startsWith('video/');
  if (allowedKinds === 'image' && isVideo) {
    throw new Error('يُسمح برفع الصور فقط لهذا العنصر.');
  }
  const buffer = Buffer.from(base64Data, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('حجم الملف يتجاوز الحد المسموح به (15 ميجابايت).');
  }

  const filename = `${crypto.randomUUID()}${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, filename);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('مسار ملف غير صالح.');
  }
  fs.writeFileSync(targetPath, buffer);
  return {
    url: `/api/uploads/${filename}`,
    mediaKind: isVideo ? 'video' : 'image',
  };
}

function deleteLocalUploadIfUnused(mediaUrl: string | null | undefined): void {
  if (!mediaUrl || !mediaUrl.startsWith('/api/uploads/')) return;
  const filename = path.basename(mediaUrl);
  if (!/^[a-f0-9-]+\.[a-z0-9]+$/i.test(filename)) return;
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return;
  try {
    if (fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // Ignore file unlink cleanup errors
  }
}

interface AuthUser {
  id: string;
  username: string;
  role: 'admin' | 'user';
  avatarUrl: string | null;
  bio: string;
  createdAt: number;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
  authTokenHash?: string;
}

function createSession(userId: string, role: 'admin' | 'user'): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, userId, role, now, now + SESSION_TTL_MS);
  return rawToken;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'جلسة غير صالحة.' });
    return;
  }
  const tokenHash = hashToken(token);
  const now = Date.now();
  const row = db
    .prepare(
      `SELECT s.token_hash, s.expires_at, u.id, u.username, u.role, u.avatar_url, u.bio, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        token_hash: string;
        expires_at: number;
        id: string;
        username: string;
        role: 'admin' | 'user';
        avatar_url: string | null;
        bio: string;
        created_at: number;
      }
    | undefined;

  if (!row || row.expires_at < now) {
    if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
    res.status(401).json({ error: 'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.' });
    return;
  }

  req.authUser = {
    id: row.id,
    username: row.username,
    role: row.role,
    avatarUrl: row.avatar_url,
    bio: row.bio,
    createdAt: row.created_at,
  };
  req.authTokenHash = tokenHash;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'admin') {
    res.status(403).json({ error: 'هذا الإجراء مخصص للمدير فقط.' });
    return;
  }
  next();
}

// Lightweight per-IP rate limiting on auth attempts
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkAuthRateLimit(req: Request, res: Response): boolean {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    authAttempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 30) {
    res.status(429).json({ error: 'محاولات دخول كثيرة جداً. يرجى الانتظار قليلاً ثم المحاولة.' });
    return false;
  }
  entry.count += 1;
  return true;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '25mb' }));

// Serve uploaded media safely
app.get('/api/uploads/:filename', (req: Request, res: Response) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-f0-9-]+\.[a-z0-9]+$/i.test(filename)) {
    res.status(400).json({ error: 'اسم ملف غير صالح.' });
    return;
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'الملف غير موجود.' });
    return;
  }
  const ext = path.extname(filename).toLowerCase();
  const mime = EXT_TO_MIME[ext] || 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(resolved);
});

// Auth routes
app.get('/api/auth/admin-status', (_req: Request, res: Response) => {
  const envPass = getEnvAdminPasscode();
  const storedHash = getStoredAdminHash();
  const needsSetup = !envPass && !storedHash;
  res.json({
    needsSetup,
    envConfigured: Boolean(envPass),
  });
});

app.post('/api/auth/admin-setup', (req: Request, res: Response) => {
  if (!checkAuthRateLimit(req, res)) return;
  const envPass = getEnvAdminPasscode();
  if (envPass) {
    res.status(409).json({ error: 'تم ضبط كلمة مرور المدير مسبقاً عبر إعدادات البيئة.' });
    return;
  }
  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (passcode.length < 4 || passcode.length > 100) {
    res.status(400).json({ error: 'يجب أن تكون كلمة مرور المدير بين 4 و 100 حرف.' });
    return;
  }

  const hash = hashPassword(passcode);
  const result = db
    .prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
    .run('admin_passcode_hash', hash);

  if (result.changes === 0) {
    res.status(409).json({ error: 'تم إعداد كلمة مرور المدير مسبقاً. يرجى تسجيل الدخول.' });
    return;
  }

  const adminUser = db
    .prepare('SELECT id, username, role, avatar_url, bio, created_at FROM users WHERE id = ?')
    .get('admin') as {
    id: string;
    username: string;
    role: 'admin';
    avatar_url: string | null;
    bio: string;
    created_at: number;
  };

  const token = createSession(adminUser.id, 'admin');
  res.status(201).json({
    token,
    user: {
      id: adminUser.id,
      username: adminUser.username,
      role: adminUser.role,
      avatarUrl: adminUser.avatar_url,
      bio: adminUser.bio,
      createdAt: adminUser.created_at,
    },
  });
});

app.post('/api/auth/admin-login', (req: Request, res: Response) => {
  if (!checkAuthRateLimit(req, res)) return;
  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (!passcode) {
    res.status(400).json({ error: 'يرجى إدخال كلمة مرور المدير.' });
    return;
  }

  const envPass = getEnvAdminPasscode();
  let valid = false;
  if (envPass) {
    valid = constantTimeStringEqual(passcode, envPass);
  } else {
    const storedHash = getStoredAdminHash();
    if (!storedHash) {
      res.status(409).json({ error: 'لم يتم إعداد كلمة مرور المدير بعد.', needsSetup: true });
      return;
    }
    valid = verifyPasswordHash(passcode, storedHash);
  }

  if (!valid) {
    res.status(401).json({ error: 'كلمة مرور المدير غير صحيحة.' });
    return;
  }

  const adminUser = db
    .prepare('SELECT id, username, role, avatar_url, bio, created_at FROM users WHERE id = ?')
    .get('admin') as {
    id: string;
    username: string;
    role: 'admin';
    avatar_url: string | null;
    bio: string;
    created_at: number;
  };

  const token = createSession(adminUser.id, 'admin');
  res.json({
    token,
    user: {
      id: adminUser.id,
      username: adminUser.username,
      role: adminUser.role,
      avatarUrl: adminUser.avatar_url,
      bio: adminUser.bio,
      createdAt: adminUser.created_at,
    },
  });
});

app.post('/api/auth/user-login', (req: Request, res: Response) => {
  if (!checkAuthRateLimit(req, res)) return;
  const rawName = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!rawName) {
    res.status(400).json({ error: 'يرجى إدخال اسم المستخدم.' });
    return;
  }

  const norm = normalizeUsername(rawName);
  const userRow = db
    .prepare(
      `SELECT id, username, role, password_hash, avatar_url, bio, created_at
       FROM users
       WHERE username_norm = ? AND role = 'user'`
    )
    .get(norm) as
    | {
        id: string;
        username: string;
        role: 'user';
        password_hash: string | null;
        avatar_url: string | null;
        bio: string;
        created_at: number;
      }
    | undefined;

  if (!userRow) {
    res.status(401).json({ error: 'الاسم أو كلمة المرور غير صحيحة. تأكد من أن المدير قد أضاف اسمك.' });
    return;
  }

  if (!userRow.password_hash) {
    res.json({
      authenticated: false,
      requiresPasswordSetup: true,
      username: userRow.username,
    });
    return;
  }

  if (!password || !verifyPasswordHash(password, userRow.password_hash)) {
    res.status(401).json({ error: 'الاسم أو كلمة المرور غير صحيحة.' });
    return;
  }

  const token = createSession(userRow.id, 'user');
  res.json({
    authenticated: true,
    token,
    user: {
      id: userRow.id,
      username: userRow.username,
      role: userRow.role,
      avatarUrl: userRow.avatar_url,
      bio: userRow.bio,
      createdAt: userRow.created_at,
    },
  });
});

app.post('/api/auth/user-setup-password', (req: Request, res: Response) => {
  if (!checkAuthRateLimit(req, res)) return;
  const rawName = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  if (!rawName) {
    res.status(400).json({ error: 'يرجى إدخال اسم المستخدم.' });
    return;
  }
  if (newPassword.length < 4 || newPassword.length > 100) {
    res.status(400).json({ error: 'يجب أن تتكون كلمة المرور الخاصة من 4 أحرف على الأقل.' });
    return;
  }

  const norm = normalizeUsername(rawName);
  const userRow = db
    .prepare(
      `SELECT id, username, role, password_hash, avatar_url, bio, created_at
       FROM users
       WHERE username_norm = ? AND role = 'user'`
    )
    .get(norm) as
    | {
        id: string;
        username: string;
        role: 'user';
        password_hash: string | null;
        avatar_url: string | null;
        bio: string;
        created_at: number;
      }
    | undefined;

  if (!userRow) {
    res.status(404).json({ error: 'اسم المستخدم غير موجود. اطلب من المدير إضافتك أولاً.' });
    return;
  }

  if (userRow.password_hash) {
    res.status(409).json({ error: 'هذا الحساب يمتلك كلمة مرور خاصة بالفعل. يرجى تسجيل الدخول بها.' });
    return;
  }

  const hashed = hashPassword(newPassword);
  const updateRes = db
    .prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash IS NULL')
    .run(hashed, userRow.id);

  if (updateRes.changes === 0) {
    res.status(409).json({ error: 'تم تعيين كلمة المرور بالفعل.' });
    return;
  }

  const token = createSession(userRow.id, 'user');
  res.status(201).json({
    authenticated: true,
    token,
    user: {
      id: userRow.id,
      username: userRow.username,
      role: userRow.role,
      avatarUrl: userRow.avatar_url,
      bio: userRow.bio,
      createdAt: userRow.created_at,
    },
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
  if (req.authTokenHash) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.authTokenHash);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ user: req.authUser });
});

// Profile updates (bio, avatar, user private password change)
app.patch('/api/users/me', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.authUser!;
  const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 220) : undefined;
  const avatarDataUrl = typeof req.body?.avatarDataUrl === 'string' ? req.body.avatarDataUrl : undefined;
  const removeAvatar = req.body?.removeAvatar === true;
  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

  let nextAvatarUrl = user.avatarUrl;
  if (removeAvatar) {
    deleteLocalUploadIfUnused(user.avatarUrl);
    nextAvatarUrl = null;
  } else if (avatarDataUrl) {
    try {
      const saved = saveUploadedDataUrl(avatarDataUrl, 'image');
      deleteLocalUploadIfUnused(user.avatarUrl);
      nextAvatarUrl = saved.url;
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر رفع الصورة.' });
      return;
    }
  }

  if (newPassword) {
    if (user.role !== 'user') {
      res.status(400).json({ error: 'لا يمكن تغيير كلمة مرور المدير من هنا.' });
      return;
    }
    if (newPassword.length < 4 || newPassword.length > 100) {
      res.status(400).json({ error: 'يجب أن تتكون كلمة المرور الجديدة من 4 أحرف على الأقل.' });
      return;
    }
    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(user.id) as { password_hash: string | null } | undefined;
    if (row?.password_hash && !verifyPasswordHash(currentPassword, row.password_hash)) {
      res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
      return;
    }
    const nextHash = hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, user.id);
  }

  const nextBio = bio !== undefined ? bio : user.bio;
  db.prepare('UPDATE users SET bio = ?, avatar_url = ? WHERE id = ?').run(nextBio, nextAvatarUrl, user.id);

  res.json({
    user: {
      ...user,
      bio: nextBio,
      avatarUrl: nextAvatarUrl,
    },
  });
});

// Public member profile
app.get('/api/users/:id/profile', requireAuth, (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.id || '');
  const profile = db
    .prepare('SELECT id, username, role, avatar_url, bio, created_at FROM users WHERE id = ?')
    .get(targetId) as
    | {
        id: string;
        username: string;
        role: 'admin' | 'user';
        avatar_url: string | null;
        bio: string;
        created_at: number;
      }
    | undefined;

  if (!profile) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }

  const stats = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM posts WHERE author_id = ?) AS postCount,
         (SELECT COUNT(*) FROM post_likes pl JOIN posts p ON p.id = pl.post_id WHERE p.author_id = ?) AS likesReceived`
    )
    .get(targetId, targetId) as { postCount: number; likesReceived: number };

  res.json({
    profile: {
      id: profile.id,
      username: profile.username,
      role: profile.role,
      avatarUrl: profile.avatar_url,
      bio: profile.bio,
      createdAt: profile.created_at,
      postCount: stats.postCount,
      likesReceived: stats.likesReceived,
    },
  });
});

// Admin endpoints (strictly admin role)
app.get('/api/admin/users', requireAuth, requireAdmin, (_req: AuthedRequest, res: Response) => {
  const users = db
    .prepare(
      `SELECT
         u.id,
         u.username,
         u.role,
         u.avatar_url,
         u.bio,
         u.created_at,
         CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS has_password,
         (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS post_count,
         (SELECT COUNT(*) FROM comments c WHERE c.author_id = u.id) AS comment_count
       FROM users u
       WHERE u.role = 'user'
       ORDER BY u.created_at DESC`
    )
    .all() as Array<{
    id: string;
    username: string;
    role: 'user';
    avatar_url: string | null;
    bio: string;
    created_at: number;
    has_password: number;
    post_count: number;
    comment_count: number;
  }>;

  const stats = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE role = 'user') AS totalUsers,
         (SELECT COUNT(*) FROM posts) AS totalPosts,
         (SELECT COUNT(*) FROM post_likes) AS totalLikes,
         (SELECT COUNT(*) FROM comments) AS totalComments`
    )
    .get() as {
    totalUsers: number;
    totalPosts: number;
    totalLikes: number;
    totalComments: number;
  };

  res.json({
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      role: u.role,
      avatarUrl: u.avatar_url,
      bio: u.bio,
      createdAt: u.created_at,
      hasPassword: Boolean(u.has_password),
      postCount: u.post_count,
      commentCount: u.comment_count,
    })),
    stats,
  });
});

app.post('/api/admin/users', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
  const rawName = typeof req.body?.username === 'string' ? req.body.username.trim().replace(/\s+/g, ' ') : '';
  const initialPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 220) : '';

  if (rawName.length < 2 || rawName.length > 40) {
    res.status(400).json({ error: 'يجب أن يكون اسم المستخدم بين 2 و 40 حرفاً.' });
    return;
  }

  const norm = normalizeUsername(rawName);
  if (norm === 'المدير') {
    res.status(400).json({ error: 'هذا الاسم محجوز للمدير.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE username_norm = ?').get(norm);
  if (existing) {
    res.status(409).json({ error: 'يوجد مستخدم مسجل بهذا الاسم بالفعل.' });
    return;
  }

  if (initialPassword && (initialPassword.length < 4 || initialPassword.length > 100)) {
    res.status(400).json({ error: 'إذا قمت بتحديد كلمة مرور مبدئية، يجب أن تكون 4 أحرف على الأقل.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const passwordHash = initialPassword ? hashPassword(initialPassword) : null;

  db.prepare(
    `INSERT INTO users (id, username, username_norm, role, password_hash, avatar_url, bio, created_at)
     VALUES (?, ?, ?, 'user', ?, NULL, ?, ?)`
  ).run(id, rawName, norm, passwordHash, bio, now);

  res.status(201).json({
    user: {
      id,
      username: rawName,
      role: 'user',
      avatarUrl: null,
      bio,
      createdAt: now,
      hasPassword: Boolean(passwordHash),
      postCount: 0,
      commentCount: 0,
    },
  });
});

app.post('/api/admin/users/:id/reset-password', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.id || '');
  const newPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

  const target = db
    .prepare("SELECT id FROM users WHERE id = ? AND role = 'user'")
    .get(targetId);
  if (!target) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }

  if (newPassword && (newPassword.length < 4 || newPassword.length > 100)) {
    res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف على الأقل.' });
    return;
  }

  const nextHash = newPassword ? hashPassword(newPassword) : null;
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, targetId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);

  res.json({
    ok: true,
    hasPassword: Boolean(nextHash),
  });
});

app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res: Response) => {
  const targetId = String(req.params.id || '');
  if (targetId === 'admin') {
    res.status(400).json({ error: 'لا يمكن حذف حساب المدير.' });
    return;
  }

  const target = db
    .prepare("SELECT id, avatar_url FROM users WHERE id = ? AND role = 'user'")
    .get(targetId) as { id: string; avatar_url: string | null } | undefined;

  if (!target) {
    res.status(404).json({ error: 'المستخدم غير موجود.' });
    return;
  }

  const userPosts = db
    .prepare('SELECT media_url FROM posts WHERE author_id = ?')
    .all(targetId) as Array<{ media_url: string | null }>;
  const userStories = db
    .prepare('SELECT media_url FROM stories WHERE author_id = ?')
    .all(targetId) as Array<{ media_url: string | null }>;

  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);

  deleteLocalUploadIfUnused(target.avatar_url);
  for (const p of userPosts) deleteLocalUploadIfUnused(p.media_url);
  for (const s of userStories) deleteLocalUploadIfUnused(s.media_url);

  res.json({ ok: true });
});

// Enrich post rows helper
function enrichPosts(
  rows: Array<{
    id: string;
    author_id: string;
    kind: 'image' | 'video' | 'text';
    caption: string;
    media_url: string | null;
    text_theme: string | null;
    location: string | null;
    created_at: number;
    updated_at: number | null;
    author_name: string;
    author_avatar: string | null;
    author_role: 'admin' | 'user';
    likes_count: number;
    comments_count: number;
    is_liked: number;
    is_saved: number;
  }>
) {
  const commentStmt = db.prepare(
    `SELECT c.id, c.post_id, c.author_id, c.body, c.created_at,
            u.username AS author_name, u.avatar_url AS author_avatar, u.role AS author_role
     FROM comments c
     JOIN users u ON u.id = c.author_id
     WHERE c.post_id = ?
     ORDER BY c.created_at ASC`
  );

  return rows.map((r) => {
    const comments = (
      commentStmt.all(r.id) as Array<{
        id: string;
        post_id: string;
        author_id: string;
        body: string;
        created_at: number;
        author_name: string;
        author_avatar: string | null;
        author_role: 'admin' | 'user';
      }>
    ).map((c) => ({
      id: c.id,
      postId: c.post_id,
      authorId: c.author_id,
      authorName: c.author_name,
      authorAvatar: c.author_avatar,
      authorRole: c.author_role,
      body: c.body,
      createdAt: c.created_at,
    }));

    return {
      id: r.id,
      authorId: r.author_id,
      authorName: r.author_name,
      authorAvatar: r.author_avatar,
      authorRole: r.author_role,
      kind: r.kind,
      caption: r.caption,
      mediaUrl: r.media_url,
      textTheme: r.text_theme,
      location: r.location,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      likesCount: r.likes_count,
      commentsCount: r.comments_count,
      isLiked: Boolean(r.is_liked),
      isSaved: Boolean(r.is_saved),
      comments,
    };
  });
}

// Posts routes
app.get('/api/posts', requireAuth, (req: AuthedRequest, res: Response) => {
  const currentUserId = req.authUser!.id;
  const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
  const queryText = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const authorId = typeof req.query.authorId === 'string' ? req.query.authorId.trim() : '';
  const savedOnly = req.query.saved === '1';

  const whereParts: string[] = [];
  const params: Array<string | number> = [currentUserId, currentUserId];

  if (filter === 'image' || filter === 'video' || filter === 'text') {
    whereParts.push('p.kind = ?');
    params.push(filter);
  }
  if (authorId) {
    whereParts.push('p.author_id = ?');
    params.push(authorId);
  }
  if (savedOnly) {
    whereParts.push('EXISTS (SELECT 1 FROM post_saves ps2 WHERE ps2.post_id = p.id AND ps2.user_id = ?)');
    params.push(currentUserId);
  }
  if (queryText) {
    whereParts.push('(p.caption LIKE ? OR u.username LIKE ? OR COALESCE(p.location, \'\') LIKE ?)');
    const likePattern = `%${queryText}%`;
    params.push(likePattern, likePattern, likePattern);
  }

  const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT
         p.id, p.author_id, p.kind, p.caption, p.media_url, p.text_theme, p.location, p.created_at, p.updated_at,
         u.username AS author_name, u.avatar_url AS author_avatar, u.role AS author_role,
         (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS likes_count,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
         EXISTS (SELECT 1 FROM post_likes pl2 WHERE pl2.post_id = p.id AND pl2.user_id = ?) AS is_liked,
         EXISTS (SELECT 1 FROM post_saves ps WHERE ps.post_id = p.id AND ps.user_id = ?) AS is_saved
       FROM posts p
       JOIN users u ON u.id = p.author_id
       ${whereClause}
       ORDER BY p.created_at DESC
       LIMIT 100`
    )
    .all(...params) as Parameters<typeof enrichPosts>[0];

  res.json({ posts: enrichPosts(rows) });
});

app.post('/api/posts', requireAuth, (req: AuthedRequest, res: Response) => {
  const currentUser = req.authUser!;
  const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, 2000) : '';
  const mediaDataUrl = typeof req.body?.mediaDataUrl === 'string' ? req.body.mediaDataUrl : '';
  const textTheme = typeof req.body?.textTheme === 'string' ? req.body.textTheme.slice(0, 32) : 'rose';
  const location = typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 80) : '';

  if (!caption && !mediaDataUrl) {
    res.status(400).json({ error: 'يرجى إضافة صورة أو فيديو أو كتابة نص للنشر.' });
    return;
  }

  let kind: 'image' | 'video' | 'text' = 'text';
  let mediaUrl: string | null = null;

  if (mediaDataUrl) {
    try {
      const saved = saveUploadedDataUrl(mediaDataUrl, 'any');
      mediaUrl = saved.url;
      kind = saved.mediaKind;
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الملف.' });
      return;
    }
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO posts (id, author_id, kind, caption, media_url, text_theme, location, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`
  ).run(id, currentUser.id, kind, caption, mediaUrl, kind === 'text' ? textTheme : null, location || null, now);

  res.status(201).json({
    post: {
      id,
      authorId: currentUser.id,
      authorName: currentUser.username,
      authorAvatar: currentUser.avatarUrl,
      authorRole: currentUser.role,
      kind,
      caption,
      mediaUrl,
      textTheme: kind === 'text' ? textTheme : null,
      location: location || null,
      createdAt: now,
      updatedAt: null,
      likesCount: 0,
      commentsCount: 0,
      isLiked: false,
      isSaved: false,
      comments: [],
    },
  });
});

app.patch('/api/posts/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT id, author_id, kind FROM posts WHERE id = ?')
    .get(postId) as { id: string; author_id: string; kind: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'المنشور غير موجود.' });
    return;
  }

  if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'لا تملك صلاحية تعديل هذا المنشور.' });
    return;
  }

  const caption = typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, 2000) : '';
  if (existing.kind === 'text' && !caption) {
    res.status(400).json({ error: 'لا يمكن ترك المنشور النصي فارغاً.' });
    return;
  }
  const location = typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 80) : '';
  const now = Date.now();

  db.prepare('UPDATE posts SET caption = ?, location = ?, updated_at = ? WHERE id = ?').run(
    caption,
    location || null,
    now,
    postId
  );

  res.json({ ok: true, caption, location: location || null, updatedAt: now });
});

app.delete('/api/posts/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT id, author_id, media_url FROM posts WHERE id = ?')
    .get(postId) as { id: string; author_id: string; media_url: string | null } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'المنشور غير موجود.' });
    return;
  }

  if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'لا تملك صلاحية حذف هذا المنشور.' });
    return;
  }

  db.prepare('DELETE FROM posts WHERE id = ?').run(postId);
  deleteLocalUploadIfUnused(existing.media_url);
  res.json({ ok: true });
});

app.post('/api/posts/:id/like', requireAuth, (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.id || '');
  const userId = req.authUser!.id;
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    res.status(404).json({ error: 'المنشور غير موجود.' });
    return;
  }

  const existing = db
    .prepare('SELECT 1 FROM post_likes WHERE post_id = ? AND user_id = ?')
    .get(postId, userId);

  let isLiked = false;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?').run(postId, userId);
    isLiked = false;
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
      postId,
      userId,
      Date.now()
    );
    isLiked = true;
  }

  const row = db
    .prepare('SELECT COUNT(*) AS count FROM post_likes WHERE post_id = ?')
    .get(postId) as { count: number };

  res.json({ isLiked, likesCount: row.count });
});

app.post('/api/posts/:id/save', requireAuth, (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.id || '');
  const userId = req.authUser!.id;
  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    res.status(404).json({ error: 'المنشور غير موجود.' });
    return;
  }

  const existing = db
    .prepare('SELECT 1 FROM post_saves WHERE post_id = ? AND user_id = ?')
    .get(postId, userId);

  let isSaved = false;
  if (existing) {
    db.prepare('DELETE FROM post_saves WHERE post_id = ? AND user_id = ?').run(postId, userId);
    isSaved = false;
  } else {
    db.prepare('INSERT INTO post_saves (post_id, user_id, created_at) VALUES (?, ?, ?)').run(
      postId,
      userId,
      Date.now()
    );
    isSaved = true;
  }

  res.json({ isSaved });
});

app.post('/api/posts/:id/comments', requireAuth, (req: AuthedRequest, res: Response) => {
  const postId = String(req.params.id || '');
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 600) : '';
  if (!body) {
    res.status(400).json({ error: 'يرجى كتابة نص التعليق.' });
    return;
  }

  const post = db.prepare('SELECT id FROM posts WHERE id = ?').get(postId);
  if (!post) {
    res.status(404).json({ error: 'المنشور غير موجود.' });
    return;
  }

  const user = req.authUser!;
  const id = crypto.randomUUID();
  const now = Date.now();
  db.prepare('INSERT INTO comments (id, post_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    postId,
    user.id,
    body,
    now
  );

  res.status(201).json({
    comment: {
      id,
      postId,
      authorId: user.id,
      authorName: user.username,
      authorAvatar: user.avatarUrl,
      authorRole: user.role,
      body,
      createdAt: now,
    },
  });
});

app.delete('/api/comments/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const commentId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT id, author_id FROM comments WHERE id = ?')
    .get(commentId) as { id: string; author_id: string } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'التعليق غير موجود.' });
    return;
  }

  if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'لا تملك صلاحية حذف هذا التعليق.' });
    return;
  }

  db.prepare('DELETE FROM comments WHERE id = ?').run(commentId);
  res.json({ ok: true });
});

// Stories routes (24h ephemeral stories)
app.get('/api/stories', requireAuth, (_req: AuthedRequest, res: Response) => {
  const now = Date.now();
  // Clean up expired stories lazily
  const expired = db
    .prepare('SELECT id, media_url FROM stories WHERE expires_at <= ?')
    .all(now) as Array<{ id: string; media_url: string | null }>;
  if (expired.length > 0) {
    db.prepare('DELETE FROM stories WHERE expires_at <= ?').run(now);
    for (const s of expired) deleteLocalUploadIfUnused(s.media_url);
  }

  const rows = db
    .prepare(
      `SELECT s.id, s.author_id, s.kind, s.text_content, s.media_url, s.theme, s.created_at, s.expires_at,
              u.username AS author_name, u.avatar_url AS author_avatar, u.role AS author_role
       FROM stories s
       JOIN users u ON u.id = s.author_id
       WHERE s.expires_at > ?
       ORDER BY s.created_at ASC`
    )
    .all(now) as Array<{
    id: string;
    author_id: string;
    kind: 'image' | 'text';
    text_content: string | null;
    media_url: string | null;
    theme: string | null;
    created_at: number;
    expires_at: number;
    author_name: string;
    author_avatar: string | null;
    author_role: 'admin' | 'user';
  }>;

  const grouped = new Map<
    string,
    {
      authorId: string;
      authorName: string;
      authorAvatar: string | null;
      authorRole: 'admin' | 'user';
      items: Array<{
        id: string;
        kind: 'image' | 'text';
        textContent: string | null;
        mediaUrl: string | null;
        theme: string | null;
        createdAt: number;
        expiresAt: number;
      }>;
    }
  >();

  for (const r of rows) {
    let group = grouped.get(r.author_id);
    if (!group) {
      group = {
        authorId: r.author_id,
        authorName: r.author_name,
        authorAvatar: r.author_avatar,
        authorRole: r.author_role,
        items: [],
      };
      grouped.set(r.author_id, group);
    }
    group.items.push({
      id: r.id,
      kind: r.kind,
      textContent: r.text_content,
      mediaUrl: r.media_url,
      theme: r.theme,
      createdAt: r.created_at,
      expiresAt: r.expires_at,
    });
  }

  res.json({ groups: Array.from(grouped.values()) });
});

app.post('/api/stories', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.authUser!;
  const textContent = typeof req.body?.textContent === 'string' ? req.body.textContent.trim().slice(0, 400) : '';
  const mediaDataUrl = typeof req.body?.mediaDataUrl === 'string' ? req.body.mediaDataUrl : '';
  const theme = typeof req.body?.theme === 'string' ? req.body.theme.slice(0, 32) : 'sunset';

  if (!textContent && !mediaDataUrl) {
    res.status(400).json({ error: 'يرجى اختيار صورة أو كتابة نص للقصة.' });
    return;
  }

  let kind: 'image' | 'text' = 'text';
  let mediaUrl: string | null = null;

  if (mediaDataUrl) {
    try {
      const saved = saveUploadedDataUrl(mediaDataUrl, 'image');
      mediaUrl = saved.url;
      kind = 'image';
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر رفع صورة القصة.' });
      return;
    }
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + 24 * 60 * 60 * 1000;

  db.prepare(
    `INSERT INTO stories (id, author_id, kind, text_content, media_url, theme, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, user.id, kind, textContent || null, mediaUrl, theme, now, expiresAt);

  res.status(201).json({
    story: {
      id,
      kind,
      textContent: textContent || null,
      mediaUrl,
      theme,
      createdAt: now,
      expiresAt,
    },
  });
});

app.delete('/api/stories/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const storyId = String(req.params.id || '');
  const existing = db
    .prepare('SELECT id, author_id, media_url FROM stories WHERE id = ?')
    .get(storyId) as { id: string; author_id: string; media_url: string | null } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'القصة غير موجودة.' });
    return;
  }

  if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'لا تملك صلاحية حذف هذه القصة.' });
    return;
  }

  db.prepare('DELETE FROM stories WHERE id = ?').run(storyId);
  deleteLocalUploadIfUnused(existing.media_url);
  res.json({ ok: true });
});

// Real-time WebSocket registry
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

// Direct Chat Routes (Friends lookup by account name + messaging)
app.get('/api/chats/lookup', requireAuth, (req: AuthedRequest, res: Response) => {
  const currentUser = req.authUser!;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';

  if (q.length < 1) {
    res.json({ accounts: [] });
    return;
  }

  const norm = normalizeUsername(q);
  const rows = db
    .prepare(
      `SELECT id, username, role, avatar_url, bio
       FROM users
       WHERE id != ? AND (username_norm = ? OR username_norm LIKE ?)
       ORDER BY CASE WHEN username_norm = ? THEN 0 ELSE 1 END, username ASC
       LIMIT 8`
    )
    .all(currentUser.id, norm, `%${norm}%`, norm) as Array<{
    id: string;
    username: string;
    role: 'admin' | 'user';
    avatar_url: string | null;
    bio: string;
  }>;

  res.json({
    accounts: rows.map((u) => ({
      id: u.id,
      username: u.username,
      role: u.role,
      avatarUrl: u.avatar_url,
      bio: u.bio,
      isOnline: isUserOnline(u.id),
    })),
  });
});

app.get('/api/chats/conversations', requireAuth, (req: AuthedRequest, res: Response) => {
  const currentUserId = req.authUser!.id;

  const peerRows = db
    .prepare(
      `SELECT DISTINCT
         CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS peer_id
       FROM direct_messages
       WHERE sender_id = ? OR receiver_id = ?`
    )
    .all(currentUserId, currentUserId, currentUserId) as Array<{ peer_id: string }>;

  const peerInfoStmt = db.prepare(
    'SELECT id, username, role, avatar_url, bio FROM users WHERE id = ?'
  );
  const lastMsgStmt = db.prepare(
    `SELECT id, sender_id, receiver_id, body, media_url, read_at, created_at
     FROM direct_messages
     WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
     ORDER BY created_at DESC
     LIMIT 1`
  );
  const unreadStmt = db.prepare(
    `SELECT COUNT(*) AS count
     FROM direct_messages
     WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL`
  );

  const conversations: Array<{
    peer: {
      id: string;
      username: string;
      role: 'admin' | 'user';
      avatarUrl: string | null;
      bio: string;
      isOnline: boolean;
    };
    lastMessage: {
      id: string;
      senderId: string;
      receiverId: string;
      body: string;
      mediaUrl: string | null;
      readAt: number | null;
      createdAt: number;
    } | null;
    unreadCount: number;
  }> = [];

  for (const row of peerRows) {
    const peer = peerInfoStmt.get(row.peer_id) as
      | {
          id: string;
          username: string;
          role: 'admin' | 'user';
          avatar_url: string | null;
          bio: string;
        }
      | undefined;
    if (!peer) continue;

    const lastMsg = lastMsgStmt.get(currentUserId, peer.id, peer.id, currentUserId) as
      | {
          id: string;
          sender_id: string;
          receiver_id: string;
          body: string;
          media_url: string | null;
          read_at: number | null;
          created_at: number;
        }
      | undefined;

    const unread = unreadStmt.get(peer.id, currentUserId) as { count: number };

    conversations.push({
      peer: {
        id: peer.id,
        username: peer.username,
        role: peer.role,
        avatarUrl: peer.avatar_url,
        bio: peer.bio,
        isOnline: isUserOnline(peer.id),
      },
      lastMessage: lastMsg
        ? {
            id: lastMsg.id,
            senderId: lastMsg.sender_id,
            receiverId: lastMsg.receiver_id,
            body: lastMsg.body,
            mediaUrl: lastMsg.media_url,
            readAt: lastMsg.read_at,
            createdAt: lastMsg.created_at,
          }
        : null,
      unreadCount: unread.count,
    });
  }

  conversations.sort((a, b) => (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0));

  res.json({ conversations });
});

app.get('/api/chats/:peerId/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const currentUserId = req.authUser!.id;
  const peerId = String(req.params.peerId || '');

  const peer = db
    .prepare('SELECT id, username, role, avatar_url, bio FROM users WHERE id = ?')
    .get(peerId) as
    | {
        id: string;
        username: string;
        role: 'admin' | 'user';
        avatar_url: string | null;
        bio: string;
      }
    | undefined;

  if (!peer) {
    res.status(404).json({ error: 'حساب الصديق غير موجود.' });
    return;
  }

  const now = Date.now();
  const markRead = db
    .prepare(
      'UPDATE direct_messages SET read_at = ? WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL'
    )
    .run(now, peerId, currentUserId);

  if (markRead.changes > 0) {
    sendToUser(peerId, {
      type: 'chat:read',
      byUserId: currentUserId,
      readAt: now,
    });
  }

  const rows = db
    .prepare(
      `SELECT id, sender_id, receiver_id, body, media_url, read_at, created_at
       FROM direct_messages
       WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
       ORDER BY created_at ASC
       LIMIT 200`
    )
    .all(currentUserId, peerId, peerId, currentUserId) as Array<{
    id: string;
    sender_id: string;
    receiver_id: string;
    body: string;
    media_url: string | null;
    read_at: number | null;
    created_at: number;
  }>;

  res.json({
    peer: {
      id: peer.id,
      username: peer.username,
      role: peer.role,
      avatarUrl: peer.avatar_url,
      bio: peer.bio,
      isOnline: isUserOnline(peer.id),
    },
    messages: rows.map((m) => ({
      id: m.id,
      senderId: m.sender_id,
      receiverId: m.receiver_id,
      body: m.body,
      mediaUrl: m.media_url,
      readAt: m.read_at,
      createdAt: m.created_at,
    })),
  });
});

app.post('/api/chats/:peerId/messages', requireAuth, (req: AuthedRequest, res: Response) => {
  const sender = req.authUser!;
  const peerId = String(req.params.peerId || '');

  if (peerId === sender.id) {
    res.status(400).json({ error: 'لا يمكنك مراسلة نفسك.' });
    return;
  }

  const peer = db
    .prepare('SELECT id, username, role, avatar_url, bio FROM users WHERE id = ?')
    .get(peerId) as
    | {
        id: string;
        username: string;
        role: 'admin' | 'user';
        avatar_url: string | null;
        bio: string;
      }
    | undefined;

  if (!peer) {
    res.status(404).json({ error: 'حساب الصديق غير موجود.' });
    return;
  }

  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
  const mediaDataUrl = typeof req.body?.mediaDataUrl === 'string' ? req.body.mediaDataUrl : '';

  if (!body && !mediaDataUrl) {
    res.status(400).json({ error: 'اكتب رسالة أو أرفق صورة للإرسال.' });
    return;
  }

  let mediaUrl: string | null = null;
  if (mediaDataUrl) {
    try {
      const saved = saveUploadedDataUrl(mediaDataUrl, 'image');
      mediaUrl = saved.url;
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرفاق الصورة.' });
      return;
    }
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO direct_messages (id, sender_id, receiver_id, body, media_url, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?)`
  ).run(id, sender.id, peerId, body, mediaUrl, now);

  const message = {
    id,
    senderId: sender.id,
    receiverId: peerId,
    body,
    mediaUrl,
    readAt: null,
    createdAt: now,
  };

  const senderPeer = {
    id: sender.id,
    username: sender.username,
    role: sender.role,
    avatarUrl: sender.avatarUrl,
    bio: sender.bio,
    isOnline: isUserOnline(sender.id),
  };

  const receiverPeer = {
    id: peer.id,
    username: peer.username,
    role: peer.role,
    avatarUrl: peer.avatar_url,
    bio: peer.bio,
    isOnline: isUserOnline(peer.id),
  };

  sendToUser(peerId, { type: 'chat:message', message, peer: senderPeer });
  sendToUser(sender.id, { type: 'chat:message', message, peer: receiverPeer });

  res.status(201).json({ message });
});

app.delete('/api/chats/messages/:messageId', requireAuth, (req: AuthedRequest, res: Response) => {
  const messageId = String(req.params.messageId || '');
  const existing = db
    .prepare('SELECT id, sender_id, receiver_id, media_url FROM direct_messages WHERE id = ?')
    .get(messageId) as
    | { id: string; sender_id: string; receiver_id: string; media_url: string | null }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'الرسالة غير موجودة.' });
    return;
  }

  if (existing.sender_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'لا تملك صلاحية حذف هذه الرسالة.' });
    return;
  }

  db.prepare('DELETE FROM direct_messages WHERE id = ?').run(messageId);
  deleteLocalUploadIfUnused(existing.media_url);

  sendToUser(existing.sender_id, {
    type: 'chat:deleted',
    messageId,
    peerId: existing.receiver_id,
  });
  sendToUser(existing.receiver_id, {
    type: 'chat:deleted',
    messageId,
    peerId: existing.sender_id,
  });

  res.json({ ok: true });
});

async function startServer() {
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
      try {
        const data = JSON.parse(raw.toString()) as {
          type?: string;
          token?: string;
          peerId?: string;
          isTyping?: boolean;
        };

        if (data.type === 'auth' && typeof data.token === 'string') {
          const tokenHash = hashToken(data.token.trim());
          const session = db
            .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
            .get(tokenHash) as { user_id: string; expires_at: number } | undefined;

          if (!session || session.expires_at < Date.now()) {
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
        }
      } catch {
        // Ignore malformed socket payloads
      }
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

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
