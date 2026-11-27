import { useEffect, useState } from 'react';
import { ArrowRight, Bookmark, Camera, Grid3X3, KeyRound, MessageCircle, Pencil } from 'lucide-react';
import { api } from '../api';
import type { Post, PublicProfile, User } from '../types';
import { fileToDataUrl } from '../utils';
import { Avatar } from './Avatar';
import { PostGrid } from './PostGrid';

interface ProfileViewProps {
  profileUserId: string;
  currentUser: User;
  onUserUpdated: (user: User) => void;
  onSelectPost: (post: Post) => void;
  onMessageUser?: (userId: string) => void;
  onBack?: () => void;
  refreshSignal: number;
}

export function ProfileView({
  profileUserId,
  currentUser,
  onUserUpdated,
  onSelectPost,
  onMessageUser,
  onBack,
  refreshSignal,
}: ProfileViewProps) {
  const isMe = profileUserId === currentUser.id;
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [savedPosts, setSavedPosts] = useState<Post[]>([]);
  const [tab, setTab] = useState<'posts' | 'saved'>('posts');
  const [loading, setLoading] = useState(true);

  const [editingBio, setEditingBio] = useState(false);
  const [bioInput, setBioInput] = useState('');
  const [savingBio, setSavingBio] = useState(false);

  const [showPassForm, setShowPassForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passMessage, setPassMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setTab('posts');

    Promise.all([
      api.getProfile(profileUserId),
      api.getPosts({ authorId: profileUserId }),
      isMe ? api.getPosts({ saved: true }) : Promise.resolve([]),
    ])
      .then(([prof, userPosts, userSaved]) => {
        if (!active) return;
        setProfile(prof);
        setBioInput(prof.bio);
        setPosts(userPosts);
        setSavedPosts(userSaved);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [profileUserId, isMe, refreshSignal]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file, 8 * 1024 * 1024);
      const updated = await api.updateMe({ avatarDataUrl: dataUrl });
      onUserUpdated(updated);
      setProfile((p) => (p ? { ...p, avatarUrl: updated.avatarUrl } : p));
    } catch (err) {
      setPassMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث الصورة الشخصية.',
      });
    }
  };

  const handleSaveBio = async () => {
    setSavingBio(true);
    try {
      const updated = await api.updateMe({ bio: bioInput });
      onUserUpdated(updated);
      setProfile((p) => (p ? { ...p, bio: updated.bio } : p));
      setEditingBio(false);
    } finally {
      setSavingBio(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassMessage(null);
    if (newPassword.length < 4) {
      setPassMessage({ type: 'err', text: 'كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل.' });
      return;
    }
    try {
      await api.updateMe({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setShowPassForm(false);
      setPassMessage({ type: 'ok', text: 'تم تحديث كلمة مرورك الخاصة بنجاح.' });
    } catch (err) {
      setPassMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تحديث كلمة المرور.',
      });
    }
  };

  if (loading || !profile) {
    return (
      <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-12 text-center text-sm text-zinc-500">
        جاري تحميل الملف الشخصي...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {onBack && !isMe && (
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3 rounded-xl text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
        >
          <ArrowRight className="w-4 h-4" />
          <span>عودة</span>
        </button>
      )}

      {/* Profile Header Card */}
      <section className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-3xl p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-6">
          <div className="relative shrink-0">
            <Avatar
              name={profile.username}
              src={profile.avatarUrl}
              role={profile.role}
              size="xl"
            />
            {isMe && (
              <label
                aria-label="تغيير الصورة الشخصية"
                className="absolute bottom-0 left-0 w-9 h-9 rounded-full bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 flex items-center justify-center cursor-pointer shadow-md hover:scale-105 transition-transform"
              >
                <Camera className="w-4 h-4" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
              </label>
            )}
          </div>

          <div className="flex-1 min-w-0 space-y-3 w-full">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-2xl font-bold text-zinc-900 dark:text-white">
                  {profile.username}
                </h1>
                {profile.role === 'admin' && (
                  <>
                    <span aria-hidden="true" className="text-zinc-400">·</span>
                    <span className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                      مدير المنصة
                    </span>
                  </>
                )}
              </div>

              {!isMe && onMessageUser && (
                <button
                  type="button"
                  onClick={() => onMessageUser(profile.id)}
                  className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>مراسلة</span>
                </button>
              )}

              {isMe && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingBio((v) => !v)}
                    className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>تعديل النبذة</span>
                  </button>
                  {currentUser.role === 'user' && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowPassForm((v) => !v);
                        setPassMessage(null);
                      }}
                      className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>كلمة المرور</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Unboxed Tabular Stats */}
            <div className="flex items-center gap-5 text-sm text-zinc-600 dark:text-zinc-400">
              <span>
                <strong className="text-zinc-900 dark:text-white tabular-nums ml-1">
                  {profile.postCount}
                </strong>
                منشور
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-zinc-900 dark:text-white tabular-nums ml-1">
                  {profile.likesReceived}
                </strong>
                إعجاب مستلم
              </span>
            </div>

            {editingBio ? (
              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <input
                  type="text"
                  value={bioInput}
                  onChange={(e) => setBioInput(e.target.value)}
                  maxLength={220}
                  placeholder="اكتب نبذة قصيرة عنك..."
                  className="flex-1 h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm"
                />
                <button
                  type="button"
                  disabled={savingBio}
                  onClick={handleSaveBio}
                  className="min-h-[44px] px-5 rounded-xl bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700"
                >
                  {savingBio ? 'جاري الحفظ...' : 'حفظ'}
                </button>
              </div>
            ) : (
              <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
                {profile.bio || (isMe ? 'أضف نبذة تعريفية لتظهر للأعضاء الآخرين.' : 'لا توجد نبذة تعريفية.')}
              </p>
            )}
          </div>
        </div>

        {passMessage && (
          <div
            className={`mt-4 px-4 py-3 rounded-xl text-sm ${
              passMessage.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
            }`}
          >
            {passMessage.text}
          </div>
        )}

        {showPassForm && isMe && currentUser.role === 'user' && (
          <form
            onSubmit={handleChangePassword}
            className="mt-5 pt-5 border-t border-zinc-200 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-3 gap-3"
          >
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="كلمة المرور الحالية"
              className="h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm"
            />
            <input
              type="password"
              required
              minLength={4}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="كلمة المرور الجديدة"
              className="h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm"
            />
            <button
              type="submit"
              className="h-11 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-sm font-semibold hover:opacity-90"
            >
              تحديث كلمة المرور
            </button>
          </form>
        )}
      </section>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
        <button
          type="button"
          onClick={() => setTab('posts')}
          className={`min-h-[42px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
            tab === 'posts'
              ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900'
              : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
          }`}
        >
          <Grid3X3 className="w-4 h-4" />
          <span>المنشورات ({posts.length})</span>
        </button>

        {isMe && (
          <button
            type="button"
            onClick={() => setTab('saved')}
            className={`min-h-[42px] px-4 rounded-xl text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
              tab === 'saved'
                ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900'
                : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <Bookmark className="w-4 h-4" />
            <span>المحفوظات ({savedPosts.length})</span>
          </button>
        )}
      </div>

      {tab === 'posts' ? (
        <PostGrid
          posts={posts}
          emptyMessage="لا توجد منشورات بعد في هذا الملف الشخصي."
          onSelectPost={onSelectPost}
        />
      ) : (
        <PostGrid
          posts={savedPosts}
          emptyMessage="لم تحفظ أي منشورات بعد."
          onSelectPost={onSelectPost}
        />
      )}
    </div>
  );
}
