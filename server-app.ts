import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  dbAll,
  dbGet,
  dbRun,
  ensureDbReady,
  isPostgres,
  isVercelEphemeralDb,
  UPLOADS_DIR,
} from './server-db.ts';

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

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

function getEnvAdminPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? '').trim();
}

async function getStoredAdminHash(): Promise<string | null> {
  const row = await dbGet<{ value: string }>('SELECT value FROM settings WHERE key = ?', 'admin_passcode_hash');
  return row ? row.value : null;
}

async function saveUploadedDataUrl(
  dataUrl: string,
  allowedKinds: 'image' | 'any'
): Promise<{ url: string; mediaKind: 'image' | 'video' }> {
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

  // Persist in database so serverless instances (Vercel) always serve media consistently
  await dbRun(
    'INSERT INTO media_files (filename, mime, data_base64, created_at) VALUES (?, ?, ?, ?)',
    filename,
    mime,
    base64Data,
    Date.now()
  );

  try {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(targetPath, buffer);
  } catch {
    // Ignore local cache write error if filesystem is read-only
  }

  return {
    url: `/api/uploads/${filename}`,
    mediaKind: isVideo ? 'video' : 'image',
  };
}

async function deleteLocalUploadIfUnused(mediaUrl: string | null | undefined): Promise<void> {
  if (!mediaUrl || !mediaUrl.startsWith('/api/uploads/')) return;
  const filename = path.basename(mediaUrl);
  if (!/^[a-f0-9-]+\.[a-z0-9]+$/i.test(filename)) return;

  try {
    await dbRun('DELETE FROM media_files WHERE filename = ?', filename);
  } catch {
    // Ignore cleanup errors
  }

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

type AsyncRouteHandler = (
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) => Promise<void> | void;

function asyncHandler(fn: AsyncRouteHandler) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

async function createSession(userId: string, role: 'admin' | 'user'): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = Date.now();
  await dbRun(
    'INSERT INTO sessions (token_hash, user_id, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    tokenHash,
    userId,
    role,
    now,
    now + SESSION_TTL_MS
  );
  return rawToken;
}

const requireAuth = asyncHandler(async (req: AuthedRequest, res: Response, next: NextFunction) => {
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
  const row = await dbGet<{
    token_hash: string;
    expires_at: number;
    id: string;
    username: string;
    role: 'admin' | 'user';
    avatar_url: string | null;
    bio: string;
    created_at: number;
  }>(
    `SELECT s.token_hash, s.expires_at, u.id, u.username, u.role, u.avatar_url, u.bio, u.created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    tokenHash
  );

  if (!row || Number(row.expires_at) < now) {
    if (row) {
      await dbRun('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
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
    createdAt: Number(row.created_at),
  };
  req.authTokenHash = tokenHash;
  next();
});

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

export const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '35mb' }));

// Ensure database connection and schema are initialized before any /api/* route
app.use(
  '/api',
  asyncHandler(async (_req: Request, _res: Response, next: NextFunction) => {
    await ensureDbReady();
    next();
  })
);

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    db: isPostgres() ? 'postgres' : 'sqlite',
    ephemeral: isVercelEphemeralDb(),
  });
});

// Serve uploaded media safely (disk cache first, DB media_files fallback for serverless)
app.get(
  '/api/uploads/:filename',
  asyncHandler(async (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    if (!/^[a-f0-9-]+\.[a-z0-9]+$/i.test(filename)) {
      res.status(400).json({ error: 'اسم ملف غير صالح.' });
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const fallbackMime = EXT_TO_MIME[ext] || 'application/octet-stream';
    const resolved = path.resolve(UPLOADS_DIR, filename);

    if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
      res.setHeader('Content-Type', fallbackMime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(resolved);
      return;
    }

    const fileRow = await dbGet<{ mime: string; data_base64: string }>(
      'SELECT mime, data_base64 FROM media_files WHERE filename = ?',
      filename
    );

    if (!fileRow) {
      res.status(404).json({ error: 'الملف غير موجود.' });
      return;
    }

    const buffer = Buffer.from(fileRow.data_base64, 'base64');
    try {
      if (resolved.startsWith(UPLOADS_DIR + path.sep)) {
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
        fs.writeFileSync(resolved, buffer);
      }
    } catch {
      // Ignore cache write errors
    }

    res.setHeader('Content-Type', fileRow.mime || fallbackMime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(buffer);
  })
);

// Auth routes
app.get(
  '/api/auth/admin-status',
  asyncHandler(async (_req: Request, res: Response) => {
    const envPass = getEnvAdminPasscode();
    const storedHash = await getStoredAdminHash();
    const needsSetup = !envPass && !storedHash;
    res.json({
      needsSetup,
      envConfigured: Boolean(envPass),
      ephemeralDbWarning: isVercelEphemeralDb(),
    });
  })
);

app.post(
  '/api/auth/admin-setup',
  asyncHandler(async (req: Request, res: Response) => {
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
    const result = await dbRun(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING',
      'admin_passcode_hash',
      hash
    );

    if (result.changes === 0) {
      res.status(409).json({ error: 'تم إعداد كلمة مرور المدير مسبقاً. يرجى تسجيل الدخول.' });
      return;
    }

    const adminUser = (await dbGet<{
      id: string;
      username: string;
      role: 'admin';
      avatar_url: string | null;
      bio: string;
      created_at: number;
    }>('SELECT id, username, role, avatar_url, bio, created_at FROM users WHERE id = ?', 'admin'))!;

    const token = await createSession(adminUser.id, 'admin');
    res.status(201).json({
      token,
      user: {
        id: adminUser.id,
        username: adminUser.username,
        role: adminUser.role,
        avatarUrl: adminUser.avatar_url,
        bio: adminUser.bio,
        createdAt: Number(adminUser.created_at),
      },
    });
  })
);

app.post(
  '/api/auth/admin-login',
  asyncHandler(async (req: Request, res: Response) => {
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
      const storedHash = await getStoredAdminHash();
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

    const adminUser = (await dbGet<{
      id: string;
      username: string;
      role: 'admin';
      avatar_url: string | null;
      bio: string;
      created_at: number;
    }>('SELECT id, username, role, avatar_url, bio, created_at FROM users WHERE id = ?', 'admin'))!;

    const token = await createSession(adminUser.id, 'admin');
    res.json({
      token,
      user: {
        id: adminUser.id,
        username: adminUser.username,
        role: adminUser.role,
        avatarUrl: adminUser.avatar_url,
        bio: adminUser.bio,
        createdAt: Number(adminUser.created_at),
      },
    });
  })
);

app.post(
  '/api/auth/user-login',
  asyncHandler(async (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, res)) return;
    const rawName = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawName) {
      res.status(400).json({ error: 'يرجى إدخال اسم المستخدم.' });
      return;
    }

    const norm = normalizeUsername(rawName);
    const userRow = await dbGet<{
      id: string;
      username: string;
      role: 'user';
      password_hash: string | null;
      avatar_url: string | null;
      bio: string;
      created_at: number;
    }>(
      `SELECT id, username, role, password_hash, avatar_url, bio, created_at
       FROM users
       WHERE username_norm = ? AND role = 'user'`,
      norm
    );

    if (!userRow) {
      res
        .status(401)
        .json({ error: 'الاسم أو كلمة المرور غير صحيحة. تأكد من أن المدير قد أضاف اسمك.' });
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

    const token = await createSession(userRow.id, 'user');
    res.json({
      authenticated: true,
      token,
      user: {
        id: userRow.id,
        username: userRow.username,
        role: userRow.role,
        avatarUrl: userRow.avatar_url,
        bio: userRow.bio,
        createdAt: Number(userRow.created_at),
      },
    });
  })
);

app.post(
  '/api/auth/user-setup-password',
  asyncHandler(async (req: Request, res: Response) => {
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
    const userRow = await dbGet<{
      id: string;
      username: string;
      role: 'user';
      password_hash: string | null;
      avatar_url: string | null;
      bio: string;
      created_at: number;
    }>(
      `SELECT id, username, role, password_hash, avatar_url, bio, created_at
       FROM users
       WHERE username_norm = ? AND role = 'user'`,
      norm
    );

    if (!userRow) {
      res.status(404).json({ error: 'اسم المستخدم غير موجود. اطلب من المدير إضافتك أولاً.' });
      return;
    }

    if (userRow.password_hash) {
      res
        .status(409)
        .json({ error: 'هذا الحساب يمتلك كلمة مرور خاصة بالفعل. يرجى تسجيل الدخول بها.' });
      return;
    }

    const hashed = hashPassword(newPassword);
    const updateRes = await dbRun(
      'UPDATE users SET password_hash = ? WHERE id = ? AND password_hash IS NULL',
      hashed,
      userRow.id
    );

    if (updateRes.changes === 0) {
      res.status(409).json({ error: 'تم تعيين كلمة المرور بالفعل.' });
      return;
    }

    const token = await createSession(userRow.id, 'user');
    res.status(201).json({
      authenticated: true,
      token,
      user: {
        id: userRow.id,
        username: userRow.username,
        role: userRow.role,
        avatarUrl: userRow.avatar_url,
        bio: userRow.bio,
        createdAt: Number(userRow.created_at),
      },
    });
  })
);

app.post(
  '/api/auth/user-register',
  asyncHandler(async (req: Request, res: Response) => {
    if (!checkAuthRateLimit(req, res)) return;
    const rawName =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().replace(/\s+/g, ' ')
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 220) : '';

    if (rawName.length < 2 || rawName.length > 40) {
      res.status(400).json({ error: 'يجب أن يكون اسم الحساب بين 2 و 40 حرفاً.' });
      return;
    }

    const norm = normalizeUsername(rawName);
    if (norm === 'المدير') {
      res.status(400).json({ error: 'هذا الاسم محجوز للمدير.' });
      return;
    }

    if (password.length < 4 || password.length > 100) {
      res.status(400).json({ error: 'يجب أن تتكون كلمة المرور الخاصة من 4 أحرف على الأقل.' });
      return;
    }

    const existing = await dbGet<{ id: string }>(
      'SELECT id FROM users WHERE username_norm = ?',
      norm
    );
    if (existing) {
      res.status(409).json({ error: 'اسم الحساب هذا مستخدم بالفعل. اختر اسماً آخر أو سجّل الدخول.' });
      return;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const passwordHash = hashPassword(password);

    await dbRun(
      `INSERT INTO users (id, username, username_norm, role, password_hash, avatar_url, bio, created_at)
       VALUES (?, ?, ?, 'user', ?, NULL, ?, ?)`,
      id,
      rawName,
      norm,
      passwordHash,
      bio,
      now
    );

    const token = await createSession(id, 'user');
    res.status(201).json({
      authenticated: true,
      token,
      user: {
        id,
        username: rawName,
        role: 'user',
        avatarUrl: null,
        bio,
        createdAt: now,
      },
    });
  })
);

app.post(
  '/api/auth/logout',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    if (req.authTokenHash) {
      await dbRun('DELETE FROM sessions WHERE token_hash = ?', req.authTokenHash);
    }
    res.json({ ok: true });
  })
);

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ user: req.authUser });
});

// Profile updates (bio, avatar, user private password change)
app.patch(
  '/api/users/me',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const user = req.authUser!;
    const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 220) : undefined;
    const avatarDataUrl =
      typeof req.body?.avatarDataUrl === 'string' ? req.body.avatarDataUrl : undefined;
    const removeAvatar = req.body?.removeAvatar === true;
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    let nextAvatarUrl = user.avatarUrl;
    if (removeAvatar) {
      await deleteLocalUploadIfUnused(user.avatarUrl);
      nextAvatarUrl = null;
    } else if (avatarDataUrl) {
      try {
        const saved = await saveUploadedDataUrl(avatarDataUrl, 'image');
        await deleteLocalUploadIfUnused(user.avatarUrl);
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
      const row = await dbGet<{ password_hash: string | null }>(
        'SELECT password_hash FROM users WHERE id = ?',
        user.id
      );
      if (row?.password_hash && !verifyPasswordHash(currentPassword, row.password_hash)) {
        res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
        return;
      }
      const nextHash = hashPassword(newPassword);
      await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', nextHash, user.id);
    }

    const nextBio = bio !== undefined ? bio : user.bio;
    await dbRun(
      'UPDATE users SET bio = ?, avatar_url = ? WHERE id = ?',
      nextBio,
      nextAvatarUrl,
      user.id
    );

    res.json({
      user: {
        ...user,
        bio: nextBio,
        avatarUrl: nextAvatarUrl,
      },
    });
  })
);

// Public member profile
app.get(
  '/api/users/:id/profile',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const targetId = String(req.params.id || '');
    const profile = await dbGet<{
      id: string;
      username: string;
      role: 'admin' | 'user';
      avatar_url: string | null;
      bio: string;
      created_at: number;
    }>('SELECT id, username, role, avatar_url, bio, created_at FROM users WHERE id = ?', targetId);

    if (!profile) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }

    const stats = (await dbGet<{ postcount: number; likesreceived: number; postCount?: number; likesReceived?: number }>(
      `SELECT
         (SELECT COUNT(*) FROM posts WHERE author_id = ?) AS "postCount",
         (SELECT COUNT(*) FROM post_likes pl JOIN posts p ON p.id = pl.post_id WHERE p.author_id = ?) AS "likesReceived"`,
      targetId,
      targetId
    ))!;

    res.json({
      profile: {
        id: profile.id,
        username: profile.username,
        role: profile.role,
        avatarUrl: profile.avatar_url,
        bio: profile.bio,
        createdAt: Number(profile.created_at),
        postCount: Number(stats.postCount ?? stats.postcount ?? 0),
        likesReceived: Number(stats.likesReceived ?? stats.likesreceived ?? 0),
      },
    });
  })
);

// Admin endpoints (strictly admin role)
app.get(
  '/api/admin/users',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const users = await dbAll<{
      id: string;
      username: string;
      role: 'user';
      avatar_url: string | null;
      bio: string;
      created_at: number;
      has_password: number;
      post_count: number;
      comment_count: number;
    }>(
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
    );

    const stats = (await dbGet<{
      totalUsers: number;
      totalPosts: number;
      totalLikes: number;
      totalComments: number;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM users WHERE role = 'user') AS "totalUsers",
         (SELECT COUNT(*) FROM posts) AS "totalPosts",
         (SELECT COUNT(*) FROM post_likes) AS "totalLikes",
         (SELECT COUNT(*) FROM comments) AS "totalComments"`
    ))!;

    res.json({
      users: users.map((u) => ({
        id: u.id,
        username: u.username,
        role: u.role,
        avatarUrl: u.avatar_url,
        bio: u.bio,
        createdAt: Number(u.created_at),
        hasPassword: Boolean(u.has_password),
        postCount: Number(u.post_count),
        commentCount: Number(u.comment_count),
      })),
      stats: {
        totalUsers: Number(stats.totalUsers),
        totalPosts: Number(stats.totalPosts),
        totalLikes: Number(stats.totalLikes),
        totalComments: Number(stats.totalComments),
      },
    });
  })
);

app.post(
  '/api/admin/users',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const rawName =
      typeof req.body?.username === 'string'
        ? req.body.username.trim().replace(/\s+/g, ' ')
        : '';
    const initialPassword =
      typeof req.body?.password === 'string' ? req.body.password.trim() : '';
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

    const existing = await dbGet<{ id: string }>(
      'SELECT id FROM users WHERE username_norm = ?',
      norm
    );
    if (existing) {
      res.status(409).json({ error: 'يوجد مستخدم مسجل بهذا الاسم بالفعل.' });
      return;
    }

    if (initialPassword && (initialPassword.length < 4 || initialPassword.length > 100)) {
      res
        .status(400)
        .json({ error: 'إذا قمت بتحديد كلمة مرور مبدئية، يجب أن تكون 4 أحرف على الأقل.' });
      return;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const passwordHash = initialPassword ? hashPassword(initialPassword) : null;

    await dbRun(
      `INSERT INTO users (id, username, username_norm, role, password_hash, avatar_url, bio, created_at)
       VALUES (?, ?, ?, 'user', ?, NULL, ?, ?)`,
      id,
      rawName,
      norm,
      passwordHash,
      bio,
      now
    );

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
  })
);

app.post(
  '/api/admin/users/:id/reset-password',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const targetId = String(req.params.id || '');
    const newPassword = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

    const target = await dbGet<{ id: string }>(
      "SELECT id FROM users WHERE id = ? AND role = 'user'",
      targetId
    );
    if (!target) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }

    if (newPassword && (newPassword.length < 4 || newPassword.length > 100)) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 4 أحرف على الأقل.' });
      return;
    }

    const nextHash = newPassword ? hashPassword(newPassword) : null;
    await dbRun('UPDATE users SET password_hash = ? WHERE id = ?', nextHash, targetId);
    await dbRun('DELETE FROM sessions WHERE user_id = ?', targetId);

    res.json({
      ok: true,
      hasPassword: Boolean(nextHash),
    });
  })
);

app.delete(
  '/api/admin/users/:id',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const targetId = String(req.params.id || '');
    if (targetId === 'admin') {
      res.status(400).json({ error: 'لا يمكن حذف حساب المدير.' });
      return;
    }

    const target = await dbGet<{ id: string; avatar_url: string | null }>(
      "SELECT id, avatar_url FROM users WHERE id = ? AND role = 'user'",
      targetId
    );

    if (!target) {
      res.status(404).json({ error: 'المستخدم غير موجود.' });
      return;
    }

    const userPosts = await dbAll<{ media_url: string | null }>(
      'SELECT media_url FROM posts WHERE author_id = ?',
      targetId
    );
    const userStories = await dbAll<{ media_url: string | null }>(
      'SELECT media_url FROM stories WHERE author_id = ?',
      targetId
    );

    await dbRun('DELETE FROM users WHERE id = ?', targetId);

    await deleteLocalUploadIfUnused(target.avatar_url);
    for (const p of userPosts) await deleteLocalUploadIfUnused(p.media_url);
    for (const s of userStories) await deleteLocalUploadIfUnused(s.media_url);

    res.json({ ok: true });
  })
);

// Sections (Custom Tabs/Spaces created and named by Admin)
app.get(
  '/api/sections',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const rows = await dbAll<{
      id: string;
      name: string;
      description: string;
      created_at: number;
      post_count: number;
    }>(
      `SELECT s.id, s.name, s.description, s.created_at,
              (SELECT COUNT(*) FROM posts p WHERE p.section_id = s.id) AS post_count
       FROM sections s
       ORDER BY s.created_at ASC`
    );

    res.json({
      sections: rows.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        createdAt: Number(s.created_at),
        postCount: Number(s.post_count),
      })),
    });
  })
);

app.post(
  '/api/admin/sections',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const rawName =
      typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 160) : '';

    if (rawName.length < 2 || rawName.length > 40) {
      res.status(400).json({ error: 'يجب أن يكون اسم الخانة بين 2 و 40 حرفاً.' });
      return;
    }

    const norm = normalizeUsername(rawName);
    const existing = await dbGet<{ id: string }>('SELECT id FROM sections WHERE name_norm = ?', norm);
    if (existing) {
      res.status(409).json({ error: 'توجد خانة بهذا الاسم بالفعل.' });
      return;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    await dbRun(
      'INSERT INTO sections (id, name, name_norm, description, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      rawName,
      norm,
      description,
      now
    );

    broadcastAll({ type: 'sections:updated' });

    res.status(201).json({
      section: {
        id,
        name: rawName,
        description,
        createdAt: now,
        postCount: 0,
      },
    });
  })
);

app.patch(
  '/api/admin/sections/:id',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const sectionId = String(req.params.id || '');
    const rawName =
      typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 160) : '';

    if (rawName.length < 2 || rawName.length > 40) {
      res.status(400).json({ error: 'يجب أن يكون اسم الخانة بين 2 و 40 حرفاً.' });
      return;
    }

    const existing = await dbGet<{ id: string }>('SELECT id FROM sections WHERE id = ?', sectionId);
    if (!existing) {
      res.status(404).json({ error: 'الخانة غير موجودة.' });
      return;
    }

    const norm = normalizeUsername(rawName);
    const duplicate = await dbGet<{ id: string }>(
      'SELECT id FROM sections WHERE name_norm = ? AND id != ?',
      norm,
      sectionId
    );
    if (duplicate) {
      res.status(409).json({ error: 'توجد خانة أخرى بهذا الاسم بالفعل.' });
      return;
    }

    await dbRun(
      'UPDATE sections SET name = ?, name_norm = ?, description = ? WHERE id = ?',
      rawName,
      norm,
      description,
      sectionId
    );

    broadcastAll({ type: 'sections:updated' });
    res.json({ ok: true, name: rawName, description });
  })
);

app.delete(
  '/api/admin/sections/:id',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const sectionId = String(req.params.id || '');
    const existing = await dbGet<{ id: string }>('SELECT id FROM sections WHERE id = ?', sectionId);
    if (!existing) {
      res.status(404).json({ error: 'الخانة غير موجودة.' });
      return;
    }

    await dbRun('DELETE FROM sections WHERE id = ?', sectionId);
    broadcastAll({ type: 'sections:updated' });
    res.json({ ok: true });
  })
);

interface RawPostRow {
  id: string;
  author_id: string;
  kind: 'image' | 'video' | 'text';
  caption: string;
  media_url: string | null;
  text_theme: string | null;
  location: string | null;
  section_id: string | null;
  section_name: string | null;
  created_at: number;
  updated_at: number | null;
  author_name: string;
  author_avatar: string | null;
  author_role: 'admin' | 'user';
  likes_count: number;
  comments_count: number;
  is_liked: number;
  is_saved: number;
}

async function enrichPosts(rows: RawPostRow[]) {
  const results = [];
  for (const r of rows) {
    const commentRows = await dbAll<{
      id: string;
      post_id: string;
      author_id: string;
      body: string;
      created_at: number;
      author_name: string;
      author_avatar: string | null;
      author_role: 'admin' | 'user';
    }>(
      `SELECT c.id, c.post_id, c.author_id, c.body, c.created_at,
              u.username AS author_name, u.avatar_url AS author_avatar, u.role AS author_role
       FROM comments c
       JOIN users u ON u.id = c.author_id
       WHERE c.post_id = ?
       ORDER BY c.created_at ASC`,
      r.id
    );

    results.push({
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
      sectionId: r.section_id,
      sectionName: r.section_name,
      createdAt: Number(r.created_at),
      updatedAt: r.updated_at !== null ? Number(r.updated_at) : null,
      likesCount: Number(r.likes_count),
      commentsCount: Number(r.comments_count),
      isLiked: Boolean(r.is_liked),
      isSaved: Boolean(r.is_saved),
      comments: commentRows.map((c) => ({
        id: c.id,
        postId: c.post_id,
        authorId: c.author_id,
        authorName: c.author_name,
        authorAvatar: c.author_avatar,
        authorRole: c.author_role,
        body: c.body,
        createdAt: Number(c.created_at),
      })),
    });
  }
  return results;
}

// Posts routes
app.get(
  '/api/posts',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUserId = req.authUser!.id;
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const queryText = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const authorId = typeof req.query.authorId === 'string' ? req.query.authorId.trim() : '';
    const sectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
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
    if (sectionId) {
      whereParts.push('p.section_id = ?');
      params.push(sectionId);
    }
    if (savedOnly) {
      whereParts.push(
        'EXISTS (SELECT 1 FROM post_saves ps2 WHERE ps2.post_id = p.id AND ps2.user_id = ?)'
      );
      params.push(currentUserId);
    }
    if (queryText) {
      whereParts.push(
        "(LOWER(p.caption) LIKE LOWER(?) OR LOWER(u.username) LIKE LOWER(?) OR LOWER(COALESCE(p.location, '')) LIKE LOWER(?))"
      );
      const likePattern = `%${queryText}%`;
      params.push(likePattern, likePattern, likePattern);
    }

    const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const rows = await dbAll<RawPostRow>(
      `SELECT
         p.id, p.author_id, p.kind, p.caption, p.media_url, p.text_theme, p.location, p.section_id, p.created_at, p.updated_at,
         s.name AS section_name,
         u.username AS author_name, u.avatar_url AS author_avatar, u.role AS author_role,
         (SELECT COUNT(*) FROM post_likes pl WHERE pl.post_id = p.id) AS likes_count,
         (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
         CASE WHEN EXISTS (SELECT 1 FROM post_likes pl2 WHERE pl2.post_id = p.id AND pl2.user_id = ?) THEN 1 ELSE 0 END AS is_liked,
         CASE WHEN EXISTS (SELECT 1 FROM post_saves ps WHERE ps.post_id = p.id AND ps.user_id = ?) THEN 1 ELSE 0 END AS is_saved
       FROM posts p
       JOIN users u ON u.id = p.author_id
       LEFT JOIN sections s ON s.id = p.section_id
       ${whereClause}
       ORDER BY p.created_at DESC
       LIMIT 100`,
      ...params
    );

    res.json({ posts: await enrichPosts(rows) });
  })
);

app.post(
  '/api/posts',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUser = req.authUser!;
    const caption =
      typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, 2000) : '';
    const mediaDataUrl = typeof req.body?.mediaDataUrl === 'string' ? req.body.mediaDataUrl : '';
    const textTheme =
      typeof req.body?.textTheme === 'string' ? req.body.textTheme.slice(0, 32) : 'rose';
    const location =
      typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 80) : '';
    const rawSectionId = typeof req.body?.sectionId === 'string' ? req.body.sectionId.trim() : '';

    if (!caption && !mediaDataUrl) {
      res.status(400).json({ error: 'يرجى إضافة صورة أو فيديو أو كتابة نص للنشر.' });
      return;
    }

    let sectionId: string | null = null;
    let sectionName: string | null = null;
    if (rawSectionId) {
      const secRow = await dbGet<{ id: string; name: string }>(
        'SELECT id, name FROM sections WHERE id = ?',
        rawSectionId
      );
      if (!secRow) {
        res.status(400).json({ error: 'الخانة المحددة غير موجودة.' });
        return;
      }
      sectionId = secRow.id;
      sectionName = secRow.name;
    }

    let kind: 'image' | 'video' | 'text' = 'text';
    let mediaUrl: string | null = null;

    if (mediaDataUrl) {
      try {
        const saved = await saveUploadedDataUrl(mediaDataUrl, 'any');
        mediaUrl = saved.url;
        kind = saved.mediaKind;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر حفظ الملف.' });
        return;
      }
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    await dbRun(
      `INSERT INTO posts (id, author_id, kind, caption, media_url, text_theme, location, section_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      id,
      currentUser.id,
      kind,
      caption,
      mediaUrl,
      kind === 'text' ? textTheme : null,
      location || null,
      sectionId,
      now
    );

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
        sectionId,
        sectionName,
        createdAt: now,
        updatedAt: null,
        likesCount: 0,
        commentsCount: 0,
        isLiked: false,
        isSaved: false,
        comments: [],
      },
    });
  })
);

app.patch(
  '/api/posts/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const postId = String(req.params.id || '');
    const existing = await dbGet<{ id: string; author_id: string; kind: string }>(
      'SELECT id, author_id, kind FROM posts WHERE id = ?',
      postId
    );

    if (!existing) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }

    if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'لا تملك صلاحية تعديل هذا المنشور.' });
      return;
    }

    const caption =
      typeof req.body?.caption === 'string' ? req.body.caption.trim().slice(0, 2000) : '';
    const location =
      typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 80) : '';
    if (existing.kind === 'text' && !caption) {
      res.status(400).json({ error: 'لا يمكن أن يكون المنشور النصي فارغاً.' });
      return;
    }

    const now = Date.now();
    await dbRun(
      'UPDATE posts SET caption = ?, location = ?, updated_at = ? WHERE id = ?',
      caption,
      location || null,
      now,
      postId
    );

    res.json({ ok: true, caption, location: location || null, updatedAt: now });
  })
);

app.delete(
  '/api/posts/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const postId = String(req.params.id || '');
    const existing = await dbGet<{ id: string; author_id: string; media_url: string | null }>(
      'SELECT id, author_id, media_url FROM posts WHERE id = ?',
      postId
    );

    if (!existing) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }

    if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'لا تملك صلاحية حذف هذا المنشور.' });
      return;
    }

    await dbRun('DELETE FROM posts WHERE id = ?', postId);
    await deleteLocalUploadIfUnused(existing.media_url);
    res.json({ ok: true });
  })
);

app.post(
  '/api/posts/:id/like',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const postId = String(req.params.id || '');
    const userId = req.authUser!.id;
    const post = await dbGet<{ id: string }>('SELECT id FROM posts WHERE id = ?', postId);
    if (!post) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }

    const existing = await dbGet<{ post_id: string }>(
      'SELECT post_id FROM post_likes WHERE post_id = ? AND user_id = ?',
      postId,
      userId
    );

    let isLiked = false;
    if (existing) {
      await dbRun('DELETE FROM post_likes WHERE post_id = ? AND user_id = ?', postId, userId);
      isLiked = false;
    } else {
      await dbRun(
        'INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)',
        postId,
        userId,
        Date.now()
      );
      isLiked = true;
    }

    const countRow = (await dbGet<{ count: number }>(
      'SELECT COUNT(*) AS count FROM post_likes WHERE post_id = ?',
      postId
    ))!;

    res.json({ isLiked, likesCount: Number(countRow.count) });
  })
);

app.post(
  '/api/posts/:id/save',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const postId = String(req.params.id || '');
    const userId = req.authUser!.id;
    const post = await dbGet<{ id: string }>('SELECT id FROM posts WHERE id = ?', postId);
    if (!post) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }

    const existing = await dbGet<{ post_id: string }>(
      'SELECT post_id FROM post_saves WHERE post_id = ? AND user_id = ?',
      postId,
      userId
    );

    let isSaved = false;
    if (existing) {
      await dbRun('DELETE FROM post_saves WHERE post_id = ? AND user_id = ?', postId, userId);
      isSaved = false;
    } else {
      await dbRun(
        'INSERT INTO post_saves (post_id, user_id, created_at) VALUES (?, ?, ?)',
        postId,
        userId,
        Date.now()
      );
      isSaved = true;
    }

    res.json({ isSaved });
  })
);

app.post(
  '/api/posts/:id/comments',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const postId = String(req.params.id || '');
    const user = req.authUser!;
    const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 500) : '';
    if (!body) {
      res.status(400).json({ error: 'يرجى كتابة تعليق قبل الإرسال.' });
      return;
    }

    const post = await dbGet<{ id: string }>('SELECT id FROM posts WHERE id = ?', postId);
    if (!post) {
      res.status(404).json({ error: 'المنشور غير موجود.' });
      return;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    await dbRun(
      'INSERT INTO comments (id, post_id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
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
  })
);

app.delete(
  '/api/comments/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const commentId = String(req.params.id || '');
    const existing = await dbGet<{ id: string; author_id: string }>(
      'SELECT id, author_id FROM comments WHERE id = ?',
      commentId
    );

    if (!existing) {
      res.status(404).json({ error: 'التعليق غير موجود.' });
      return;
    }

    if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'لا تملك صلاحية حذف هذا التعليق.' });
      return;
    }

    await dbRun('DELETE FROM comments WHERE id = ?', commentId);
    res.json({ ok: true });
  })
);

// Stories (24h moments)
app.get(
  '/api/stories',
  requireAuth,
  asyncHandler(async (_req: AuthedRequest, res: Response) => {
    const now = Date.now();
    await dbRun('DELETE FROM stories WHERE expires_at <= ?', now);

    const rows = await dbAll<{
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
    }>(
      `SELECT s.id, s.author_id, s.kind, s.text_content, s.media_url, s.theme, s.created_at, s.expires_at,
              u.username AS author_name, u.avatar_url AS author_avatar, u.role AS author_role
       FROM stories s
       JOIN users u ON u.id = s.author_id
       WHERE s.expires_at > ?
       ORDER BY s.created_at ASC`,
      now
    );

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
        createdAt: Number(r.created_at),
        expiresAt: Number(r.expires_at),
      });
    }

    res.json({ groups: Array.from(grouped.values()) });
  })
);

app.post(
  '/api/stories',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const user = req.authUser!;
    const textContent =
      typeof req.body?.textContent === 'string' ? req.body.textContent.trim().slice(0, 400) : '';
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
        const saved = await saveUploadedDataUrl(mediaDataUrl, 'image');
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

    await dbRun(
      `INSERT INTO stories (id, author_id, kind, text_content, media_url, theme, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      user.id,
      kind,
      textContent || null,
      mediaUrl,
      theme,
      now,
      expiresAt
    );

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
  })
);

app.delete(
  '/api/stories/:id',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const storyId = String(req.params.id || '');
    const existing = await dbGet<{ id: string; author_id: string; media_url: string | null }>(
      'SELECT id, author_id, media_url FROM stories WHERE id = ?',
      storyId
    );

    if (!existing) {
      res.status(404).json({ error: 'القصة غير موجودة.' });
      return;
    }

    if (existing.author_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'لا تملك صلاحية حذف هذه القصة.' });
      return;
    }

    await dbRun('DELETE FROM stories WHERE id = ?', storyId);
    await deleteLocalUploadIfUnused(existing.media_url);
    res.json({ ok: true });
  })
);

// Optional real-time bridge (hooked by persistent Node/WS server; no-op in Vercel Serverless)
export interface RealtimeBridge {
  isUserOnline: (userId: string) => boolean;
  sendToUser: (userId: string, event: unknown) => void;
  broadcastAll: (event: unknown) => void;
}

let realtimeBridge: RealtimeBridge = {
  isUserOnline: () => false,
  sendToUser: () => {},
  broadcastAll: () => {},
};

export function setRealtimeBridge(bridge: RealtimeBridge): void {
  realtimeBridge = bridge;
}

function isUserOnline(userId: string): boolean {
  return realtimeBridge.isUserOnline(userId);
}

function sendToUser(userId: string, event: unknown): void {
  realtimeBridge.sendToUser(userId, event);
}

function broadcastAll(event: unknown): void {
  realtimeBridge.broadcastAll(event);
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

// Direct Chat Routes (Friends lookup by account name + messaging)
app.get(
  '/api/chats/lookup',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUser = req.authUser!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';

    if (q.length < 1) {
      res.json({ accounts: [] });
      return;
    }

    const norm = normalizeUsername(q);
    const rows = await dbAll<{
      id: string;
      username: string;
      role: 'admin' | 'user';
      avatar_url: string | null;
      bio: string;
    }>(
      `SELECT id, username, role, avatar_url, bio
       FROM users
       WHERE id != ? AND (username_norm = ? OR username_norm LIKE ?)
       ORDER BY CASE WHEN username_norm = ? THEN 0 ELSE 1 END, username ASC
       LIMIT 8`,
      currentUser.id,
      norm,
      `%${norm}%`,
      norm
    );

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
  })
);

app.get(
  '/api/chats/conversations',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUserId = req.authUser!.id;

    const peerRows = await dbAll<{ peer_id: string }>(
      `SELECT DISTINCT
         CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS peer_id
       FROM direct_messages
       WHERE sender_id = ? OR receiver_id = ?`,
      currentUserId,
      currentUserId,
      currentUserId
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
      const peer = await dbGet<{
        id: string;
        username: string;
        role: 'admin' | 'user';
        avatar_url: string | null;
        bio: string;
      }>('SELECT id, username, role, avatar_url, bio FROM users WHERE id = ?', row.peer_id);
      if (!peer) continue;

      const lastMsg = await dbGet<{
        id: string;
        sender_id: string;
        receiver_id: string;
        body: string;
        media_url: string | null;
        read_at: number | null;
        created_at: number;
      }>(
        `SELECT id, sender_id, receiver_id, body, media_url, read_at, created_at
         FROM direct_messages
         WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
         ORDER BY created_at DESC
         LIMIT 1`,
        currentUserId,
        peer.id,
        peer.id,
        currentUserId
      );

      const unread = (await dbGet<{ count: number }>(
        `SELECT COUNT(*) AS count
         FROM direct_messages
         WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL`,
        peer.id,
        currentUserId
      ))!;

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
              readAt: lastMsg.read_at !== null ? Number(lastMsg.read_at) : null,
              createdAt: Number(lastMsg.created_at),
            }
          : null,
        unreadCount: Number(unread.count),
      });
    }

    conversations.sort(
      (a, b) => (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0)
    );

    res.json({ conversations });
  })
);

app.get(
  '/api/chats/:peerId/messages',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUserId = req.authUser!.id;
    const peerId = String(req.params.peerId || '');

    const peer = await dbGet<{
      id: string;
      username: string;
      role: 'admin' | 'user';
      avatar_url: string | null;
      bio: string;
    }>('SELECT id, username, role, avatar_url, bio FROM users WHERE id = ?', peerId);

    if (!peer) {
      res.status(404).json({ error: 'حساب الصديق غير موجود.' });
      return;
    }

    const now = Date.now();
    const markRead = await dbRun(
      'UPDATE direct_messages SET read_at = ? WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL',
      now,
      peerId,
      currentUserId
    );

    if (markRead.changes > 0) {
      sendToUser(peerId, {
        type: 'chat:read',
        byUserId: currentUserId,
        readAt: now,
      });
    }

    const rows = await dbAll<{
      id: string;
      sender_id: string;
      receiver_id: string;
      body: string;
      media_url: string | null;
      read_at: number | null;
      created_at: number;
    }>(
      `SELECT id, sender_id, receiver_id, body, media_url, read_at, created_at
       FROM direct_messages
       WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
       ORDER BY created_at ASC
       LIMIT 200`,
      currentUserId,
      peerId,
      peerId,
      currentUserId
    );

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
        readAt: m.read_at !== null ? Number(m.read_at) : null,
        createdAt: Number(m.created_at),
      })),
    });
  })
);

app.post(
  '/api/chats/:peerId/messages',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const sender = req.authUser!;
    const peerId = String(req.params.peerId || '');

    if (peerId === sender.id) {
      res.status(400).json({ error: 'لا يمكنك مراسلة نفسك.' });
      return;
    }

    const peer = await dbGet<{
      id: string;
      username: string;
      role: 'admin' | 'user';
      avatar_url: string | null;
      bio: string;
    }>('SELECT id, username, role, avatar_url, bio FROM users WHERE id = ?', peerId);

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
        const saved = await saveUploadedDataUrl(mediaDataUrl, 'image');
        mediaUrl = saved.url;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرفاق الصورة.' });
        return;
      }
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    await dbRun(
      `INSERT INTO direct_messages (id, sender_id, receiver_id, body, media_url, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
      id,
      sender.id,
      peerId,
      body,
      mediaUrl,
      now
    );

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
  })
);

app.delete(
  '/api/chats/messages/:messageId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const messageId = String(req.params.messageId || '');
    const existing = await dbGet<{
      id: string;
      sender_id: string;
      receiver_id: string;
      media_url: string | null;
    }>(
      'SELECT id, sender_id, receiver_id, media_url FROM direct_messages WHERE id = ?',
      messageId
    );

    if (!existing) {
      res.status(404).json({ error: 'الرسالة غير موجودة.' });
      return;
    }

    if (existing.sender_id !== req.authUser!.id && req.authUser!.role !== 'admin') {
      res.status(403).json({ error: 'لا تملك صلاحية حذف هذه الرسالة.' });
      return;
    }

    await dbRun('DELETE FROM direct_messages WHERE id = ?', messageId);
    await deleteLocalUploadIfUnused(existing.media_url);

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
  })
);

// Group Chat Routes (سوالف جماعية)
app.get(
  '/api/chats/members',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUser = req.authUser!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';
    const norm = normalizeUsername(q);

    const rows = q
      ? await dbAll<{
          id: string;
          username: string;
          role: 'admin' | 'user';
          avatar_url: string | null;
          bio: string;
        }>(
          `SELECT id, username, role, avatar_url, bio
           FROM users
           WHERE id != ? AND (username_norm = ? OR username_norm LIKE ?)
           ORDER BY CASE WHEN username_norm = ? THEN 0 ELSE 1 END, username ASC
           LIMIT 30`,
          currentUser.id,
          norm,
          `%${norm}%`,
          norm
        )
      : await dbAll<{
          id: string;
          username: string;
          role: 'admin' | 'user';
          avatar_url: string | null;
          bio: string;
        }>(
          `SELECT id, username, role, avatar_url, bio
           FROM users
           WHERE id != ?
           ORDER BY username ASC
           LIMIT 30`,
          currentUser.id
        );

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
  })
);

async function buildGroupSummary(groupId: string, viewerId: string) {
  const group = await dbGet<{
    id: string;
    name: string;
    description: string;
    creator_id: string;
    created_at: number;
  }>('SELECT id, name, description, creator_id, created_at FROM chat_groups WHERE id = ?', groupId);
  if (!group) return null;

  const membership = await dbGet<{ role: 'owner' | 'member'; last_read_at: number }>(
    'SELECT role, last_read_at FROM chat_group_members WHERE group_id = ? AND user_id = ?',
    groupId,
    viewerId
  );
  if (!membership) return null;

  const memberCountRow = (await dbGet<{ count: number }>(
    'SELECT COUNT(*) AS count FROM chat_group_members WHERE group_id = ?',
    groupId
  ))!;

  const lastMsg = await dbGet<{
    id: string;
    group_id: string;
    sender_id: string;
    body: string;
    media_url: string | null;
    created_at: number;
    sender_name: string;
    sender_avatar: string | null;
    sender_role: 'admin' | 'user';
  }>(
    `SELECT m.id, m.group_id, m.sender_id, m.body, m.media_url, m.created_at,
            u.username AS sender_name, u.avatar_url AS sender_avatar, u.role AS sender_role
     FROM chat_group_messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.group_id = ?
     ORDER BY m.created_at DESC
     LIMIT 1`,
    groupId
  );

  const unreadRow = (await dbGet<{ count: number }>(
    `SELECT COUNT(*) AS count
     FROM chat_group_messages
     WHERE group_id = ? AND sender_id != ? AND created_at > ?`,
    groupId,
    viewerId,
    Number(membership.last_read_at)
  ))!;

  return {
    id: group.id,
    name: group.name,
    description: group.description,
    creatorId: group.creator_id,
    myRole: membership.role,
    createdAt: Number(group.created_at),
    memberCount: Number(memberCountRow.count),
    unreadCount: Number(unreadRow.count),
    lastMessage: lastMsg
      ? {
          id: lastMsg.id,
          groupId: lastMsg.group_id,
          senderId: lastMsg.sender_id,
          senderName: lastMsg.sender_name,
          senderAvatar: lastMsg.sender_avatar,
          senderRole: lastMsg.sender_role,
          body: lastMsg.body,
          mediaUrl: lastMsg.media_url,
          createdAt: Number(lastMsg.created_at),
        }
      : null,
  };
}

app.get(
  '/api/groups',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUserId = req.authUser!.id;
    const rows = await dbAll<{ group_id: string }>(
      'SELECT group_id FROM chat_group_members WHERE user_id = ?',
      currentUserId
    );

    const summaries = await Promise.all(
      rows.map((r) => buildGroupSummary(r.group_id, currentUserId))
    );
    const groups = summaries.filter(
      (g): g is NonNullable<Awaited<ReturnType<typeof buildGroupSummary>>> => g !== null
    );

    groups.sort(
      (a, b) =>
        (b.lastMessage?.createdAt ?? b.createdAt) - (a.lastMessage?.createdAt ?? a.createdAt)
    );

    res.json({ groups });
  })
);

app.post(
  '/api/groups',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const creator = req.authUser!;
    const name =
      typeof req.body?.name === 'string' ? req.body.name.trim().replace(/\s+/g, ' ') : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 180) : '';
    const rawMemberIds = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];

    if (name.length < 2 || name.length > 50) {
      res.status(400).json({ error: 'يجب أن يكون اسم القروب بين 2 و 50 حرفاً.' });
      return;
    }

    const groupId = crypto.randomUUID();
    const now = Date.now();

    await dbRun(
      'INSERT INTO chat_groups (id, name, description, creator_id, created_at) VALUES (?, ?, ?, ?, ?)',
      groupId,
      name,
      description,
      creator.id,
      now
    );

    await dbRun(
      'INSERT INTO chat_group_members (group_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
      groupId,
      creator.id,
      'owner',
      now,
      now
    );

    const uniqueIds = Array.from(
      new Set<string>(
        (rawMemberIds as unknown[])
          .filter(
            (id: unknown): id is string =>
              typeof id === 'string' && id.trim().length > 0 && id !== creator.id
          )
          .slice(0, 50)
      )
    );

    const addedMembers: string[] = [];
    for (const memberId of uniqueIds) {
      const exists = await dbGet<{ id: string }>('SELECT id FROM users WHERE id = ?', memberId);
      if (exists) {
        await dbRun(
          'INSERT INTO chat_group_members (group_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
          groupId,
          memberId,
          'member',
          now,
          0
        );
        addedMembers.push(memberId);
      }
    }

    for (const memberId of addedMembers) {
      sendToUser(memberId, { type: 'group:updated', groupId });
    }

    const summary = await buildGroupSummary(groupId, creator.id);
    res.status(201).json({ group: summary });
  })
);

app.get(
  '/api/groups/:groupId/messages',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUserId = req.authUser!.id;
    const groupId = String(req.params.groupId || '');

    const membership = await dbGet<{ role: 'owner' | 'member' }>(
      'SELECT role FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      currentUserId
    );

    if (!membership) {
      res.status(403).json({ error: 'لست عضواً في هذا القروب أو القروب غير موجود.' });
      return;
    }

    const now = Date.now();
    await dbRun(
      'UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?',
      now,
      groupId,
      currentUserId
    );

    const group = await buildGroupSummary(groupId, currentUserId);
    if (!group) {
      res.status(404).json({ error: 'القروب غير موجود.' });
      return;
    }

    const memberRows = await dbAll<{
      id: string;
      username: string;
      user_role: 'admin' | 'user';
      avatar_url: string | null;
      bio: string;
      group_role: 'owner' | 'member';
      joined_at: number;
    }>(
      `SELECT u.id, u.username, u.role AS user_role, u.avatar_url, u.bio, gm.role AS group_role, gm.joined_at
       FROM chat_group_members gm
       JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = ?
       ORDER BY CASE WHEN gm.role = 'owner' THEN 0 ELSE 1 END, gm.joined_at ASC`,
      groupId
    );

    const messageRows = await dbAll<{
      id: string;
      group_id: string;
      sender_id: string;
      body: string;
      media_url: string | null;
      created_at: number;
      sender_name: string;
      sender_avatar: string | null;
      sender_role: 'admin' | 'user';
    }>(
      `SELECT m.id, m.group_id, m.sender_id, m.body, m.media_url, m.created_at,
              u.username AS sender_name, u.avatar_url AS sender_avatar, u.role AS sender_role
       FROM chat_group_messages m
       JOIN users u ON u.id = m.sender_id
       WHERE m.group_id = ?
       ORDER BY m.created_at ASC
       LIMIT 250`,
      groupId
    );

    res.json({
      group,
      members: memberRows.map((m) => ({
        id: m.id,
        username: m.username,
        userRole: m.user_role,
        groupRole: m.group_role,
        avatarUrl: m.avatar_url,
        bio: m.bio,
        joinedAt: Number(m.joined_at),
        isOnline: isUserOnline(m.id),
      })),
      messages: messageRows.map((m) => ({
        id: m.id,
        groupId: m.group_id,
        senderId: m.sender_id,
        senderName: m.sender_name,
        senderAvatar: m.sender_avatar,
        senderRole: m.sender_role,
        body: m.body,
        mediaUrl: m.media_url,
        createdAt: Number(m.created_at),
      })),
    });
  })
);

app.post(
  '/api/groups/:groupId/read',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const currentUserId = req.authUser!.id;
    const groupId = String(req.params.groupId || '');
    const now = Date.now();
    const result = await dbRun(
      'UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?',
      now,
      groupId,
      currentUserId
    );
    if (result.changes === 0) {
      res.status(403).json({ error: 'لست عضواً في هذا القروب.' });
      return;
    }
    res.json({ ok: true });
  })
);

app.post(
  '/api/groups/:groupId/messages',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const sender = req.authUser!;
    const groupId = String(req.params.groupId || '');

    const membership = await dbGet<{ role: 'owner' | 'member' }>(
      'SELECT role FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      sender.id
    );
    if (!membership) {
      res.status(403).json({ error: 'لست عضواً في هذا القروب.' });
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
        const saved = await saveUploadedDataUrl(mediaDataUrl, 'image');
        mediaUrl = saved.url;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر إرفاق الصورة.' });
        return;
      }
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    await dbRun(
      `INSERT INTO chat_group_messages (id, group_id, sender_id, body, media_url, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      groupId,
      sender.id,
      body,
      mediaUrl,
      now
    );

    await dbRun(
      'UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?',
      now,
      groupId,
      sender.id
    );

    const message = {
      id,
      groupId,
      senderId: sender.id,
      senderName: sender.username,
      senderAvatar: sender.avatarUrl,
      senderRole: sender.role,
      body,
      mediaUrl,
      createdAt: now,
    };

    await sendToGroupMembers(groupId, {
      type: 'group:message',
      groupId,
      message,
    });

    res.status(201).json({ message });
  })
);

app.post(
  '/api/groups/:groupId/members',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const actor = req.authUser!;
    const groupId = String(req.params.groupId || '');
    const targetUserId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';

    const actorMembership = await dbGet<{ role: 'owner' | 'member' }>(
      'SELECT role FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      actor.id
    );

    if (!actorMembership) {
      res.status(403).json({ error: 'لست عضواً في هذا القروب.' });
      return;
    }

    if (actorMembership.role !== 'owner' && actor.role !== 'admin') {
      res.status(403).json({ error: 'إضافة الأعضاء متاحة لمنشئ القروب أو المدير.' });
      return;
    }

    const targetUser = await dbGet<{
      id: string;
      username: string;
      role: 'admin' | 'user';
      avatar_url: string | null;
      bio: string;
    }>('SELECT id, username, role, avatar_url, bio FROM users WHERE id = ?', targetUserId);

    if (!targetUser) {
      res.status(404).json({ error: 'الحساب غير موجود.' });
      return;
    }

    const existingMember = await dbGet<{ user_id: string }>(
      'SELECT user_id FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      targetUserId
    );
    if (existingMember) {
      res.status(409).json({ error: 'هذا العضو موجود بالفعل في القروب.' });
      return;
    }

    const now = Date.now();
    await dbRun(
      'INSERT INTO chat_group_members (group_id, user_id, role, joined_at, last_read_at) VALUES (?, ?, ?, ?, 0)',
      groupId,
      targetUserId,
      'member',
      now
    );

    await sendToGroupMembers(groupId, { type: 'group:updated', groupId });

    res.status(201).json({
      member: {
        id: targetUser.id,
        username: targetUser.username,
        userRole: targetUser.role,
        groupRole: 'member' as const,
        avatarUrl: targetUser.avatar_url,
        bio: targetUser.bio,
        joinedAt: now,
        isOnline: isUserOnline(targetUser.id),
      },
    });
  })
);

app.delete(
  '/api/groups/:groupId/members/:userId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const actor = req.authUser!;
    const groupId = String(req.params.groupId || '');
    const targetUserId = String(req.params.userId || '');

    const actorMembership = await dbGet<{ role: 'owner' | 'member' }>(
      'SELECT role FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      actor.id
    );

    const isSelfLeave = targetUserId === actor.id;
    if (!actorMembership && actor.role !== 'admin') {
      res.status(403).json({ error: 'لا تملك صلاحية تنفيذ هذا الإجراء.' });
      return;
    }
    if (!isSelfLeave && actorMembership?.role !== 'owner' && actor.role !== 'admin') {
      res.status(403).json({ error: 'إزالة الأعضاء متاحة لمنشئ القروب أو المدير.' });
      return;
    }

    const targetMembership = await dbGet<{ role: 'owner' | 'member' }>(
      'SELECT role FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      targetUserId
    );

    if (!targetMembership) {
      res.status(404).json({ error: 'العضو غير موجود في القروب.' });
      return;
    }

    await dbRun(
      'DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      targetUserId
    );

    const remaining = await dbAll<{ user_id: string; role: 'owner' | 'member' }>(
      'SELECT user_id, role FROM chat_group_members WHERE group_id = ? ORDER BY joined_at ASC',
      groupId
    );

    if (remaining.length === 0) {
      const msgs = await dbAll<{ media_url: string | null }>(
        'SELECT media_url FROM chat_group_messages WHERE group_id = ?',
        groupId
      );
      await dbRun('DELETE FROM chat_groups WHERE id = ?', groupId);
      for (const m of msgs) await deleteLocalUploadIfUnused(m.media_url);
      sendToUser(targetUserId, { type: 'group:removed', groupId });
      res.json({ ok: true, groupDeleted: true });
      return;
    }

    if (targetMembership.role === 'owner' && !remaining.some((m) => m.role === 'owner')) {
      await dbRun(
        "UPDATE chat_group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?",
        groupId,
        remaining[0].user_id
      );
    }

    sendToUser(targetUserId, { type: 'group:removed', groupId });
    await sendToGroupMembers(groupId, { type: 'group:updated', groupId });
    res.json({ ok: true, groupDeleted: false });
  })
);

app.delete(
  '/api/groups/:groupId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const actor = req.authUser!;
    const groupId = String(req.params.groupId || '');

    const group = await dbGet<{ id: string; creator_id: string }>(
      'SELECT id, creator_id FROM chat_groups WHERE id = ?',
      groupId
    );
    if (!group) {
      res.status(404).json({ error: 'القروب غير موجود.' });
      return;
    }

    const membership = await dbGet<{ role: 'owner' | 'member' }>(
      'SELECT role FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      groupId,
      actor.id
    );

    if (membership?.role !== 'owner' && group.creator_id !== actor.id && actor.role !== 'admin') {
      res.status(403).json({ error: 'حذف القروب متاح لمنشئ القروب أو المدير فقط.' });
      return;
    }

    const memberIds = (
      await dbAll<{ user_id: string }>(
        'SELECT user_id FROM chat_group_members WHERE group_id = ?',
        groupId
      )
    ).map((m) => m.user_id);

    const msgs = await dbAll<{ media_url: string | null }>(
      'SELECT media_url FROM chat_group_messages WHERE group_id = ?',
      groupId
    );

    await dbRun('DELETE FROM chat_groups WHERE id = ?', groupId);
    for (const m of msgs) await deleteLocalUploadIfUnused(m.media_url);

    for (const uid of memberIds) {
      sendToUser(uid, { type: 'group:removed', groupId });
    }

    res.json({ ok: true });
  })
);

app.delete(
  '/api/groups/messages/:messageId',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res: Response) => {
    const actor = req.authUser!;
    const messageId = String(req.params.messageId || '');

    const existing = await dbGet<{
      id: string;
      group_id: string;
      sender_id: string;
      media_url: string | null;
    }>(
      'SELECT id, group_id, sender_id, media_url FROM chat_group_messages WHERE id = ?',
      messageId
    );

    if (!existing) {
      res.status(404).json({ error: 'الرسالة غير موجودة.' });
      return;
    }

    const membership = await dbGet<{ role: 'owner' | 'member' }>(
      'SELECT role FROM chat_group_members WHERE group_id = ? AND user_id = ?',
      existing.group_id,
      actor.id
    );

    if (
      existing.sender_id !== actor.id &&
      membership?.role !== 'owner' &&
      actor.role !== 'admin'
    ) {
      res.status(403).json({ error: 'لا تملك صلاحية حذف هذه الرسالة.' });
      return;
    }

    await dbRun('DELETE FROM chat_group_messages WHERE id = ?', messageId);
    await deleteLocalUploadIfUnused(existing.media_url);

    await sendToGroupMembers(existing.group_id, {
      type: 'group:msg_deleted',
      groupId: existing.group_id,
      messageId,
    });

    res.json({ ok: true });
  })
);

app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'المسار غير موجود.' });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const e = err as { type?: string; status?: number; statusCode?: number };
  if (e?.type === 'entity.too.large' || e?.status === 413 || e?.statusCode === 413) {
    res.status(413).json({ error: 'حجم الملف المرفق كبير جداً. يرجى اختيار ملف أصغر.' });
    return;
  }
  if (e?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'صيغة البيانات المرسلة غير صالحة.' });
    return;
  }
  console.error('Unhandled server error:', err);
  res.status(500).json({ error: 'حدث خطأ داخلي في الخادم. يرجى المحاولة مرة أخرى.' });
});
