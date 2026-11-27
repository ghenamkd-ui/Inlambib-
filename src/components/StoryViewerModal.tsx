import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ImagePlus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { StoryGroup, User } from '../types';
import { fileToDataUrl, formatRelativeArabicTime, getTextTheme, TEXT_THEMES } from '../utils';
import { Avatar } from './Avatar';

interface StoryViewerModalProps {
  groups: StoryGroup[];
  initialGroupIndex: number;
  currentUser: User;
  onClose: () => void;
  onChanged: () => void;
}

export function StoryViewerModal({
  groups,
  initialGroupIndex,
  currentUser,
  onClose,
  onChanged,
}: StoryViewerModalProps) {
  const [groupIdx, setGroupIdx] = useState(initialGroupIndex);
  const [itemIdx, setItemIdx] = useState(0);
  const [deleting, setDeleting] = useState(false);

  const currentGroup = groups[groupIdx];
  const currentStory = currentGroup?.items[itemIdx];

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  if (!currentGroup || !currentStory) return null;

  const canDelete =
    currentUser.role === 'admin' || currentUser.id === currentGroup.authorId;

  const handleNext = () => {
    if (itemIdx < currentGroup.items.length - 1) {
      setItemIdx((i) => i + 1);
    } else if (groupIdx < groups.length - 1) {
      setGroupIdx((g) => g + 1);
      setItemIdx(0);
    } else {
      onClose();
    }
  };

  const handlePrev = () => {
    if (itemIdx > 0) {
      setItemIdx((i) => i - 1);
    } else if (groupIdx > 0) {
      const prevGroup = groups[groupIdx - 1];
      setGroupIdx((g) => g - 1);
      setItemIdx(Math.max(0, prevGroup.items.length - 1));
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.deleteStory(currentStory.id);
      onChanged();
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const theme = getTextTheme(currentStory.theme);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="عرض القصة"
    >
      <div className="relative w-full max-w-md h-[82vh] max-h-[760px] rounded-3xl overflow-hidden bg-zinc-950 border border-zinc-800 flex flex-col">
        {/* Progress bars */}
        <div className="absolute top-0 inset-x-0 z-20 p-3.5 bg-gradient-to-b from-black/75 via-black/35 to-transparent">
          <div className="flex gap-1.5 mb-3">
            {currentGroup.items.map((item, idx) => (
              <div
                key={item.id}
                className="flex-1 h-1 rounded-full bg-white/30 overflow-hidden"
              >
                <div
                  className={`h-full rounded-full transition-all ${
                    idx <= itemIdx ? 'w-full bg-white' : 'w-0 bg-white'
                  }`}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar
                name={currentGroup.authorName}
                src={currentGroup.authorAvatar}
                role={currentGroup.authorRole}
                size="sm"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {currentGroup.authorName}
                </p>
                <p className="text-xs text-zinc-300">
                  {formatRelativeArabicTime(currentStory.createdAt)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {canDelete && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  aria-label="حذف القصة"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-white/90 hover:bg-white/15 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق"
                className="w-10 h-10 rounded-full flex items-center justify-center text-white hover:bg-white/15 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Story Media / Text Canvas */}
        <div className="flex-1 relative flex items-center justify-center">
          {currentStory.kind === 'image' && currentStory.mediaUrl ? (
            <>
              <img
                src={currentStory.mediaUrl}
                alt={currentStory.textContent || currentGroup.authorName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              {currentStory.textContent && (
                <div className="absolute bottom-8 inset-x-6 p-4 rounded-2xl bg-black/60 backdrop-blur-md text-white text-center text-base font-medium leading-relaxed">
                  {currentStory.textContent}
                </div>
              )}
            </>
          ) : (
            <div
              className={`w-full h-full flex items-center justify-center p-8 text-center ${theme.className} ${theme.textClass}`}
            >
              <p className="font-display text-2xl font-bold leading-relaxed whitespace-pre-wrap text-balance">
                {currentStory.textContent}
              </p>
            </div>
          )}

          {/* Navigation Controls */}
          <button
            type="button"
            onClick={handlePrev}
            aria-label="السابق"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={handleNext}
            aria-label="التالي"
            className="absolute left-2 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}

interface CreateStoryModalProps {
  onClose: () => void;
  onCreated: () => void;
}

export function CreateStoryModal({ onClose, onCreated }: CreateStoryModalProps) {
  const [textContent, setTextContent] = useState('');
  const [mediaDataUrl, setMediaDataUrl] = useState<string | null>(null);
  const [themeId, setThemeId] = useState('crimson');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await fileToDataUrl(file, 10 * 1024 * 1024);
      setMediaDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الصورة.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textContent.trim() && !mediaDataUrl) {
      setError('اختر صورة أو اكتب نصاً للقصة.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.createStory({
        textContent: textContent.trim(),
        mediaDataUrl: mediaDataUrl || undefined,
        theme: themeId,
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر نشر القصة.');
    } finally {
      setSaving(false);
    }
  };

  const activeTheme = getTextTheme(themeId);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="إضافة قصة"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white dark:bg-[#141417] border border-zinc-200 dark:border-zinc-800 rounded-3xl overflow-hidden shadow-xl"
      >
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">إضافة قصة (24 ساعة)</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-sm">
              {error}
            </div>
          )}

          {mediaDataUrl ? (
            <div className="relative rounded-2xl overflow-hidden aspect-[4/5] max-h-72 bg-zinc-900">
              <img src={mediaDataUrl} alt="معاينة القصة" className="w-full h-full object-cover" />
              <button
                type="button"
                onClick={() => setMediaDataUrl(null)}
                className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-black/70 text-white text-xs font-medium"
              >
                إزالة الصورة
              </button>
            </div>
          ) : (
            <div className={`rounded-2xl p-6 min-h-[180px] flex items-center justify-center ${activeTheme.className} ${activeTheme.textClass}`}>
              <textarea
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
                rows={4}
                maxLength={350}
                placeholder="اكتب لحظة أو عبارة سريعة..."
                className="w-full bg-transparent text-center font-display text-lg font-bold placeholder:opacity-60 focus:outline-none resize-none"
              />
            </div>
          )}

          {mediaDataUrl && (
            <input
              type="text"
              value={textContent}
              onChange={(e) => setTextContent(e.target.value)}
              maxLength={200}
              placeholder="تعليق اختياري على الصورة..."
              className="w-full h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm"
            />
          )}

          <div className="flex items-center justify-between gap-3">
            <label className="min-h-[42px] px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center gap-2 text-sm font-medium cursor-pointer">
              <ImagePlus className="w-4 h-4 text-rose-600" />
              <span>إرفاق صورة</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleFile}
                className="hidden"
              />
            </label>

            {!mediaDataUrl && (
              <div className="flex items-center gap-1.5">
                {TEXT_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setThemeId(t.id)}
                    aria-label={t.label}
                    className={`w-7 h-7 rounded-full ${t.className} ${
                      themeId === t.id ? 'ring-2 ring-rose-500 ring-offset-2 dark:ring-offset-[#141417]' : ''
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-zinc-200 dark:border-zinc-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-6 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold"
          >
            {saving ? 'جاري النشر...' : 'نشر القصة'}
          </button>
        </div>
      </form>
    </div>
  );
}
