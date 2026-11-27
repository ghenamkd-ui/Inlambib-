import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, User as UserIcon, ArrowRight } from 'lucide-react';
import { api } from '../api';
import type { User } from '../types';

interface AuthGateProps {
  onAuthenticated: (user: User) => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

type SelectedRole = 'user' | 'admin';

export function AuthGate({ onAuthenticated, isDark, onToggleTheme }: AuthGateProps) {
  const [role, setRole] = useState<SelectedRole>('user');

  // User login states
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showUserPass, setShowUserPass] = useState(false);

  // First-time user private password setup
  const [pendingSetupUsername, setPendingSetupUsername] = useState<string | null>(null);
  const [newUserPassword, setNewUserPassword] = useState('');
  const [confirmUserPassword, setConfirmUserPassword] = useState('');

  // Admin states
  const [adminNeedsSetup, setAdminNeedsSetup] = useState<boolean | null>(null);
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
        if (active) setAdminNeedsSetup(res.needsSetup);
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
        <span className="font-display text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-white whitespace-nowrap shrink-0">
          inlambib
        </span>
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
          {/* Editorial Showcase Image Side */}
          <div className="relative min-h-[240px] lg:min-h-[580px] bg-zinc-900 overflow-hidden order-1 lg:order-2">
            <img
              src="/src/assets/images/lamma_social_showcase_1795786551331.jpg"
              alt="أصدقاء يشاركون اللحظات والصور في منصة inlambib"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent flex flex-col justify-end p-7 sm:p-9">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white leading-snug text-balance">
                مساحتك الخاصة لمشاركة الصور واللحظات
              </h2>
              <p className="mt-2.5 text-sm sm:text-base text-zinc-200 leading-relaxed max-w-md">
                انشر صورك ومقاطع الفيديو وأفكارك بحرية مع أعضاء مجتمعك، مع خصوصية كاملة لكل حساب بكلمة مرور خاصة.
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
                    placeholder="اكتب اسمك المسجل لدى المدير"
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
                      placeholder="اتركه فارغاً إذا كانت هذه أول مرة تدخل فيها"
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
