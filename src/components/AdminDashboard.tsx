import { useEffect, useState } from 'react';
import { KeyRound, Search, Trash2, UserPlus, Users } from 'lucide-react';
import { api } from '../api';
import type { AdminStats, AdminUserSummary } from '../types';
import { formatRelativeArabicTime } from '../utils';
import { Avatar } from './Avatar';

interface AdminDashboardProps {
  onMembersChanged: () => void;
}

export function AdminDashboard({ onMembersChanged }: AdminDashboardProps) {
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [stats, setStats] = useState<AdminStats>({
    totalUsers: 0,
    totalPosts: 0,
    totalLikes: 0,
    totalComments: 0,
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Quick Add Member state
  const [newName, setNewName] = useState('');
  const [newPass, setNewPass] = useState('');
  const [adding, setAdding] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inline password reset or delete confirmation per user
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPassValue, setResetPassValue] = useState('');
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  const loadUsers = async () => {
    setLoading(true);
    try {
      const data = await api.getAdminUsers();
      setUsers(data.users);
      setStats(data.stats);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadUsers();
  }, []);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmedName = newName.trim();
    if (trimmedName.length < 2) {
      setFeedback({ type: 'err', text: 'يرجى كتابة اسم العضو (حرفين على الأقل).' });
      return;
    }

    setAdding(true);
    try {
      const created = await api.addAdminUser({
        username: trimmedName,
        password: newPass.trim() || undefined,
      });
      setUsers((prev) => [created, ...prev]);
      setStats((s) => ({ ...s, totalUsers: s.totalUsers + 1 }));
      setNewName('');
      setNewPass('');
      setFeedback({
        type: 'ok',
        text: created.hasPassword
          ? `تمت إضافة "${created.username}" مع كلمة المرور المحددة.`
          : `تمت إضافة "${created.username}". سيقوم بتعيين كلمة مروره الخاصة عند أول دخول.`,
      });
      onMembersChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إضافة المستخدم.',
      });
    } finally {
      setAdding(false);
    }
  };

  const handleResetPassword = async (userId: string) => {
    try {
      const res = await api.resetAdminUserPassword(userId, resetPassValue.trim());
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, hasPassword: res.hasPassword } : u))
      );
      setResetTargetId(null);
      setResetPassValue('');
      setFeedback({
        type: 'ok',
        text: res.hasPassword
          ? 'تم تعيين كلمة مرور جديدة للمستخدم.'
          : 'تم مسح كلمة مرور المستخدم ليتمكن من تعيين كلمة مرور جديدة عند الدخول.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر إعادة تعيين كلمة المرور.',
      });
    }
  };

  const handleDeleteUser = async (userId: string) => {
    try {
      await api.deleteAdminUser(userId);
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      setStats((s) => ({ ...s, totalUsers: Math.max(0, s.totalUsers - 1) }));
      setDeleteTargetId(null);
      onMembersChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر حذف المستخدم.',
      });
    }
  };

  const filteredUsers = users.filter((u) =>
    u.username.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Header & Summary KPIs */}
      <section className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-3xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-zinc-200/80 dark:border-zinc-800">
          <div>
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400 mb-1">
              صلاحيات المدير
            </p>
            <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white">
              إدارة المستخدمين والمجتمع
            </h1>
          </div>
          <div className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            <Users className="w-4 h-4 text-rose-600" />
            <span className="tabular-nums font-semibold text-zinc-900 dark:text-white">
              {stats.totalUsers}
            </span>
            <span>عضو مسجل</span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-6">
          <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">الأعضاء</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              {stats.totalUsers}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">المنشورات</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              {stats.totalPosts}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">الإعجابات</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              {stats.totalLikes}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">التعليقات</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums text-zinc-900 dark:text-white">
              {stats.totalComments}
            </p>
          </div>
        </div>
      </section>

      {/* Quick Add User Form (Just type their name!) */}
      <section className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-3xl p-6 sm:p-8">
        <div className="mb-5">
          <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
            إضافة عضو جديد
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            يكفي كتابة اسم الشخص لإضافته مباشرة. عند دخوله لأول مرة سيضع كلمة مروره الخاصة بنفسه، أو يمكنك تحديد كلمة مرور مبدئية له الآن.
          </p>
        </div>

        {feedback && (
          <div
            className={`mb-4 px-4 py-3 rounded-xl text-sm ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleAddUser} className="grid grid-cols-1 sm:grid-cols-[1.2fr_1fr_auto] gap-3">
          <input
            type="text"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="اسم العضو الجديد (مثال: أحمد علي)"
            className="h-12 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
          />
          <input
            type="text"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            placeholder="كلمة مرور مبدئية (اختياري)"
            className="h-12 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
          />
          <button
            type="submit"
            disabled={adding}
            className="h-12 px-6 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>{adding ? 'جاري الإضافة...' : 'إضافة العضو'}</span>
          </button>
        </form>
      </section>

      {/* Users Directory */}
      <section className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-3xl overflow-hidden">
        <div className="p-6 border-b border-zinc-200/80 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
            قائمة المستخدمين المسجلين
          </h2>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالاسم..."
              className="w-full h-10 pr-10 pl-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-zinc-500">جاري تحميل المستخدمين...</div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500">
            {users.length === 0
              ? 'لا يوجد مستخدمون مضافون بعد. أضف أول عضو من النموذج أعلاه.'
              : 'لا توجد نتائج مطابقة للبحث.'}
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {filteredUsers.map((u) => (
              <div key={u.id} className="p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <Avatar name={u.username} src={u.avatarUrl} size="md" />
                    <div className="min-w-0">
                      <p className="font-semibold text-zinc-900 dark:text-white truncate">
                        {u.username}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                        <span
                          className={
                            u.hasPassword
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : 'text-amber-600 dark:text-amber-400 font-medium'
                          }
                        >
                          {u.hasPassword ? 'كلمة مرور مفعّلة' : 'بانتظار تعيين كلمة المرور'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{u.postCount} منشور</span>
                        <span aria-hidden="true">·</span>
                        <span>أُضيف {formatRelativeArabicTime(u.createdAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setResetTargetId((cur) => (cur === u.id ? null : u.id));
                        setResetPassValue('');
                        setDeleteTargetId(null);
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>إدارة كلمة المرور</span>
                    </button>

                    {deleteTargetId === u.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDeleteUser(u.id)}
                          className="min-h-[40px] px-3 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                        >
                          تأكيد الحذف
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTargetId(null)}
                          className="min-h-[40px] px-3 rounded-xl text-xs text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTargetId(u.id);
                          setResetTargetId(null);
                        }}
                        aria-label={`حذف ${u.username}`}
                        className="min-h-[40px] min-w-[40px] rounded-xl text-zinc-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                {resetTargetId === u.id && (
                  <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={resetPassValue}
                      onChange={(e) => setResetPassValue(e.target.value)}
                      placeholder="اكتب كلمة مرور جديدة، أو اتركه فارغاً ليختارها المستخدم بنفسه"
                      className="flex-1 h-10 px-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleResetPassword(u.id)}
                      className="min-h-[40px] px-4 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold"
                    >
                      {resetPassValue.trim() ? 'تعيين كلمة المرور' : 'مسح كلمة المرور الحالية'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
