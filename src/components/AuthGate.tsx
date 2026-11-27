import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  ShieldCheck,
  User as UserIcon,
  UserPlus,
} from 'lucide-react';
import { api } from '../api';
import type { User } from '../types';

export const APP_ICON_URL = '/assets/aistudio/Image_November_27__2026_-_8_48PM_5c42b9ee';

interface AuthGateProps {
  onAuthenticated: (user: User) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

type SelectedRole = 'user' | 'admin';
type UserAuthMode = 'login' | 'register';

export function AuthGate({ onAuthenticated, isDark, onToggleTheme }: AuthGateProps) {
  const [role, setRole] = useState<SelectedRole>('user');
  const [userAuthMode, setUserAuthMode] = useState<UserAuthMode>('login');

  // User login states
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showUserPass, setShowUserPass] = useState(false);

  // User self-registration states
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [regBio, setRegBio] = useState('');
  const [showRegPass, setShowRegPass] = useState(false);

  // First-time user private password setup (when added by Admin without password)
  const [pendingSetupUsername, setPendingSetupUsername] = useState<string | null>(null);
  const [newUserPassword, setNewUserPassword] = useState('');
  const [confirmUserPassword, setConfirmUserPassword] = useState('');

  // Admin states
  const [adminNeedsSetup, setAdminNeedsSetup] = useState<boolean | null>(null);
  const [ephemeralDbWarning, setEphemeralDbWarning] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminConfirmPasscode, setAdminConfirmPasscode] = useState('');
  const [showAdminPass, setShowAdminPass] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getAdminStatus()
      .then((res) => {
        if (active) {
          setAdminNeedsSetup(res.needsSetup);
          setEphemeralDbWarning(Boolean(res.ephemeralDbWarning));
        }
      })
      .catch(() => {
        if (active) setAdminNeedsSetup(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const switchRole = (next: SelectedRole) => {
    setRole(next);
    setError(null);
    setPendingSetupUsername(null);
  };

  const handleUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.loginUser(username, password);
      if (res.authenticated) {
        onAuthenticated(res.user);
      } else if (res.requiresPasswordSetup) {
        setPendingSetupUsername(res.username);
        setNewUserPassword('');
        setConfirmUserPassword('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.');
    } finally {
      setLoading(false);
    }
  };

  const handleUserPasswordSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingSetupUsername) return;
    setError(null);

    if (newUserPassword.length < 4) {
      setError('يجب أن تتكون كلمة المرور الخاصة من 4 أحرف على الأقل.');
      return;
    }
    if (newUserPassword !== confirmUserPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }

    setLoading(true);
    try {
      const user = await api.setupUserPassword(pendingSetupUsername, newUserPassword);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ كلمة المرور.');
    } finally {
      setLoading(false);
    }
  };

  const handleUserRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = regUsername.trim();
    if (trimmed.length < 2) {
      setError('يجب أن يكون اسم الحساب حرفين على الأقل.');
      return;
    }
    if (regPassword.length < 4) {
      setError('يجب أن تتكون كلمة المرور الخاصة من 4 أحرف على الأقل.');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }

    setLoading(true);
    try {
      const user = await api.registerUser({
        username: trimmed,
        password: regPassword,
        bio: regBio.trim(),
      });
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء الحساب.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (adminNeedsSetup) {
      if (adminPasscode.trim().length < 4) {
        setError('يجب أن تتكون كلمة مرور المدير من 4 أحرف على الأقل.');
        return;
      }
      if (adminPasscode.trim() !== adminConfirmPasscode.trim()) {
        setError('كلمتا المرور غير متطابقتين.');
        return;
      }
      setLoading(true);
      try {
        const adminUser = await api.setupAdmin(adminPasscode.trim());
        onAuthenticated(adminUser);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر إعداد حساب المدير.');
      } finally {
        setLoading(false);
      }
      return;
    }

    setLoading(true);
    try {
      const adminUser = await api.loginAdmin(adminPasscode.trim());
      onAuthenticated(adminUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'كلمة مرور المدير غير صحيحة.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] dark:bg-[#0A0A0B] text-zinc-900 dark:text-zinc-100">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src={APP_ICON_URL}
            alt="شعار منصة inlambib"
            className="w-9 h-9 rounded-xl object-cover border border-zinc-200/80 dark:border-zinc-800"
          />
          <span className="font-display text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-white whitespace-nowrap shrink-0">
            inlambib
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="min-h-[40px] px-4 py-2 text-sm font-medium rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141417] text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800/70 transition-colors whitespace-nowrap shrink-0"
        >
          {isDark ? 'الوضع النهاري' : 'الوضع الليلي'}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 pb-12 pt-4">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-3xl overflow-hidden shadow-sm items-stretch">
          {/* App Brand Image Showcase Side */}
          <div className="relative min-h-[300px] lg:min-h-[600px] bg-[#0B0C14] overflow-hidden order-1 lg:order-2 flex items-center justify-center">
            <img
              src={APP_ICON_URL}
              alt="شعار منصة inlambib — إنلامبيب"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent flex flex-col justify-end p-7 sm:p-9">
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white leading-snug text-balance">
                مساحتك الخاصة لمشاركة الصور واللحظات والدردشة
              </h2>
              <p className="mt-2 text-xs sm:text-sm text-zinc-300 leading-relaxed max-w-md">
                أنشئ حسابك الخاص أو سجّل دخولك، وانشر في الخانات والقصص اليومية وتواصل مع أصدقائك مباشرة.
              </p>
            </div>
          </div>

          {/* Role Selection & Login Form Side */}
          <div className="p-7 sm:p-10 lg:p-12 flex flex-col justify-center order-2 lg:order-1">
            <div className="mb-7">
              <p className="text-xs font-medium text-rose-600 dark:text-rose-400 mb-1.5">
                بوابة الدخول
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-zinc-900 dark:text-white text-balance">
                اختر نوع الحساب للمتابعة
              </h1>
            </div>

            {/* Role Selector Tabs */}
            <div
              role="tablist"
              aria-label="اختيار نوع الحساب"
              className="grid grid-cols-2 gap-1.5 p-1.5 bg-zinc-100 dark:bg-zinc-900 rounded-2xl mb-7"
            >
              <button
                type="button"
                role="tab"
                aria-selected={role === 'user'}
                onClick={() => switchRole('user')}
                className={`min-h-[44px] flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all whitespace-nowrap shrink-0 ${
                  role === 'user'
                    ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <UserIcon className="w-4 h-4" />
                <span>مستخدم</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={role === 'admin'}
                onClick={() => switchRole('admin')}
                className={`min-h-[44px] flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all whitespace-nowrap shrink-0 ${
                  role === 'admin'
                    ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                <span>مدير</span>
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-5 px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/70 text-rose-700 dark:text-rose-300 text-sm"
              >
                {error}
              </div>
            )}

            {/* USER ROLE FLOW */}
            {role === 'user' && !pendingSetupUsername && (
              <div className="space-y-5">
                {/* Login vs Self-Register Switcher */}
                <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setUserAuthMode('login');
                      setError(null);
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors ${
                      userAuthMode === 'login'
                        ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    تسجيل الدخول
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUserAuthMode('register');
                      setError(null);
                    }}
                    className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 ${
                      userAuthMode === 'register'
                        ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>إنشاء حساب جديد</span>
                  </button>
                </div>

                {userAuthMode === 'login' ? (
                  <form onSubmit={handleUserSubmit} className="space-y-4">
                    <div>
                      <label
                        htmlFor="user-name-input"
                        className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                      >
                        الاسم
                      </label>
                      <input
                        id="user-name-input"
                        type="text"
                        required
                        autoComplete="username"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="اكتب اسم حسابك"
                        className="w-full h-12 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500 transition-colors"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="user-password-input"
                        className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                      >
                        كلمة المرور الخاصة بك
                      </label>
                      <div className="relative">
                        <input
                          id="user-password-input"
                          type={showUserPass ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="اتركه فارغاً إذا أضافك المدير لأول مرة"
                          className="w-full h-12 pl-12 pr-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500 transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowUserPass((v) => !v)}
                          aria-label={showUserPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                          className="absolute left-1.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                        >
                          {showUserPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                      <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                        تحمي كلمة المرور الخاصة حسابك بحيث لا يستطيع أي شخص آخر الدخول باسمك.
                      </p>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-12 mt-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      {loading ? 'جاري التحقق...' : 'دخول إلى الحساب'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleUserRegister} className="space-y-3.5">
                    <div>
                      <label
                        htmlFor="reg-username-input"
                        className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                      >
                        اختر اسم حسابك
                      </label>
                      <input
                        id="reg-username-input"
                        type="text"
                        required
                        minLength={2}
                        maxLength={40}
                        value={regUsername}
                        onChange={(e) => setRegUsername(e.target.value)}
                        placeholder="مثال: سارة محمد"
                        className="w-full h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500 transition-colors"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="reg-password-input"
                        className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                      >
                        كلمة المرور الخاصة
                      </label>
                      <div className="relative">
                        <input
                          id="reg-password-input"
                          type={showRegPass ? 'text' : 'password'}
                          required
                          minLength={4}
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="4 أحرف على الأقل"
                          className="w-full h-11 pl-12 pr-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500 transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPass((v) => !v)}
                          aria-label={showRegPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                          className="absolute left-1.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-zinc-500"
                        >
                          {showRegPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="reg-confirm-input"
                        className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                      >
                        تأكيد كلمة المرور
                      </label>
                      <input
                        id="reg-confirm-input"
                        type={showRegPass ? 'text' : 'password'}
                        required
                        minLength={4}
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        placeholder="أعد كتابة كلمة المرور"
                        className="w-full h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500 transition-colors"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="reg-bio-input"
                        className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                      >
                        نبذة قصيرة (اختياري)
                      </label>
                      <input
                        id="reg-bio-input"
                        type="text"
                        maxLength={220}
                        value={regBio}
                        onChange={(e) => setRegBio(e.target.value)}
                        placeholder="عرّف أصدقاءك بنفسك..."
                        className="w-full h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500 transition-colors"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full h-12 mt-1 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>{loading ? 'جاري إنشاء الحساب...' : 'إنشاء الحساب والدخول'}</span>
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* FIRST-TIME USER PRIVATE PASSWORD SETUP */}
            {role === 'user' && pendingSetupUsername && (
              <form onSubmit={handleUserPasswordSetup} className="space-y-4">
                <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-white">
                    <KeyRound className="w-4 h-4 text-rose-600" />
                    <span>مرحباً {pendingSetupUsername} — تعيين كلمة مرورك الخاصة</span>
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    أضافك المدير للتو. اختر الآن كلمة مرور خاصة بك لكي لا يدخل أحد آخر على حسابك مستقبلاً.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="new-user-pass"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    كلمة المرور الجديدة
                  </label>
                  <input
                    id="new-user-pass"
                    type="password"
                    required
                    minLength={4}
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    placeholder="4 أحرف على الأقل"
                    className="w-full h-12 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="confirm-user-pass"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    تأكيد كلمة المرور
                  </label>
                  <input
                    id="confirm-user-pass"
                    type="password"
                    required
                    minLength={4}
                    value={confirmUserPassword}
                    onChange={(e) => setConfirmUserPassword(e.target.value)}
                    placeholder="أعد كتابة كلمة المرور"
                    className="w-full h-12 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500"
                  />
                </div>

                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingSetupUsername(null);
                      setError(null);
                    }}
                    className="min-h-[48px] px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-sm font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center gap-1.5"
                  >
                    <ArrowRight className="w-4 h-4" />
                    <span>رجوع</span>
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 h-12 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold text-sm transition-colors"
                  >
                    {loading ? 'جاري الحفظ...' : 'حفظ كلمة المرور والدخول'}
                  </button>
                </div>
              </form>
            )}

            {/* ADMIN ROLE FLOW */}
            {role === 'admin' && (
              <form onSubmit={handleAdminSubmit} className="space-y-4">
                {ephemeralDbWarning && (
                  <div className="p-4 rounded-2xl bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/60">
                    <p className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                      ملاحظة النشر على Vercel
                    </p>
                    <p className="mt-1 text-xs text-sky-800 dark:text-sky-300 leading-relaxed">
                      لتخزين الحسابات والمنشورات بشكل دائم على Vercel، أضف قاعدة بيانات Postgres من لوحة Vercel (Storage ← Neon Postgres) لربط DATABASE_URL ثم أعد النشر.
                    </p>
                  </div>
                )}

                {adminNeedsSetup && (
                  <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                      تفعيل كلمة مرور المدير لأول مرة
                    </p>
                    <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      أدخل كلمة مرور المدير التي تريد اعتمادها للبدء وإدارة الأعضاء. سيتم تشفيرها وحفظها على الخادم.
                    </p>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="admin-passcode-input"
                    className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                  >
                    {adminNeedsSetup ? 'اعتماد كلمة مرور المدير' : 'كلمة مرور المدير'}
                  </label>
                  <div className="relative">
                    <input
                      id="admin-passcode-input"
                      type={showAdminPass ? 'text' : 'password'}
                      required
                      value={adminPasscode}
                      onChange={(e) => setAdminPasscode(e.target.value)}
                      placeholder="أدخل كلمة مرور المدير"
                      className="w-full h-12 pl-12 pr-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPass((v) => !v)}
                      aria-label={showAdminPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                      className="absolute left-1.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                    >
                      {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {adminNeedsSetup && (
                  <div>
                    <label
                      htmlFor="admin-passcode-confirm"
                      className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5"
                    >
                      تأكيد كلمة مرور المدير
                    </label>
                    <input
                      id="admin-passcode-confirm"
                      type={showAdminPass ? 'text' : 'password'}
                      required
                      value={adminConfirmPasscode}
                      onChange={(e) => setAdminConfirmPasscode(e.target.value)}
                      placeholder="أعد إدخال كلمة مرور المدير"
                      className="w-full h-12 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40 focus:border-rose-500"
                    />
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || adminNeedsSetup === null}
                  className="w-full h-12 mt-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200 disabled:opacity-60 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2"
                >
                  <Lock className="w-4 h-4" />
                  <span>
                    {loading
                      ? 'جاري التحقق...'
                      : adminNeedsSetup
                      ? 'تفعيل ودخول كمدير'
                      : 'دخول لوحة المدير والمنصة'}
                  </span>
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
