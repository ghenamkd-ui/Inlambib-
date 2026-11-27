import { useState } from 'react';
import { Film, FolderOpen, ImagePlus, MapPin, Type, X } from 'lucide-react';
import { api } from '../api';
import type { CustomSection, Post } from '../types';
import { fileToDataUrl, getTextTheme, TEXT_THEMES } from '../utils';

interface CreatePostModalProps {
  sections: CustomSection[];
  defaultSectionId?: string | null;
  onClose: () => void;
  onCreated: (post: Post) => void;
}

type ComposerMode = 'media' | 'text';

export function CreatePostModal({
  sections,
  defaultSectionId = null,
  onClose,
  onCreated,
}: CreatePostModalProps) {
  const [mode, setMode] = useState<ComposerMode>('media');
  const [caption, setCaption] = useState('');
  const [location, setLocation] = useState('');
  const [sectionId, setSectionId] = useState(defaultSectionId ?? '');
  const [mediaDataUrl, setMediaDataUrl] = useState<string | null>(null);
  const [mediaIsVideo, setMediaIsVideo] = useState(false);
  const [textTheme, setTextTheme] = useState('obsidian');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const isVideo = file.type.startsWith('video/');
      const dataUrl = await fileToDataUrl(file, 14 * 1024 * 1024);
      setMediaDataUrl(dataUrl);
      setMediaIsVideo(isVideo);
      setMode('media');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قراءة الملف.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'media' && !mediaDataUrl && !caption.trim()) {
      setError('اختر صورة أو فيديو، أو اكتب نصاً للنشر.');
      return;
    }
    if (mode === 'text' && !caption.trim()) {
      setError('اكتب نص المنشور أولاً.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await api.createPost({
        caption: caption.trim(),
        mediaDataUrl: mode === 'media' && mediaDataUrl ? mediaDataUrl : undefined,
        textTheme: mode === 'text' || !mediaDataUrl ? textTheme : undefined,
        location: location.trim() || undefined,
        sectionId: sectionId || undefined,
      });
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر نشر المنشور.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeTheme = getTextTheme(textTheme);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="إنشاء منشور جديد"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg bg-white dark:bg-[#141417] border border-zinc-200 dark:border-zinc-800 rounded-3xl overflow-hidden shadow-xl max-h-[92vh] flex flex-col"
      >
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0">
          <h2 className="font-display text-lg font-bold">إنشاء منشور جديد</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-xl">
            <button
              type="button"
              onClick={() => setMode('media')}
              className={`min-h-[42px] rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors ${
                mode === 'media'
                  ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              <ImagePlus className="w-4 h-4" />
              <span>صورة أو فيديو</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('text');
                setMediaDataUrl(null);
              }}
              className={`min-h-[42px] rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors ${
                mode === 'text'
                  ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400'
              }`}
            >
              <Type className="w-4 h-4" />
              <span>بطاقة نصية</span>
            </button>
          </div>

          {error && (
            <div className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 text-sm">
              {error}
            </div>
          )}

          {mode === 'media' ? (
            <>
              {mediaDataUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-zinc-950 max-h-80 flex items-center justify-center">
                  {mediaIsVideo ? (
                    <video
                      src={mediaDataUrl}
                      controls
                      className="w-full max-h-80 object-contain"
                    />
                  ) : (
                    <img
                      src={mediaDataUrl}
                      alt="معاينة المنشور"
                      className="w-full max-h-80 object-contain"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMediaDataUrl(null);
                      setMediaIsVideo(false);
                    }}
                    className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-black/75 text-white text-xs font-medium"
                  >
                    تغيير الملف
                  </button>
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center gap-3 p-8 rounded-2xl border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-rose-500 dark:hover:border-rose-500 bg-zinc-50/70 dark:bg-zinc-900/50 cursor-pointer transition-colors text-center">
                  <div className="flex items-center gap-3 text-rose-600">
                    <ImagePlus className="w-7 h-7" />
                    <Film className="w-7 h-7" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-zinc-900 dark:text-white">
                      اختر صورة أو مقطع فيديو من جهازك
                    </p>
                    <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      JPG, PNG, WEBP, GIF, MP4, WEBM · حتى 14 ميجابايت
                    </p>
                  </div>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              )}

              <div>
                <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  الوصف أو التعليق
                </label>
                <textarea
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="اكتب ما يدور في بالك، أو شارك تفاصيل هذه اللحظة..."
                  className="w-full p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40 resize-none"
                />
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div
                className={`rounded-2xl p-6 min-h-[210px] flex items-center justify-center ${activeTheme.className} ${activeTheme.textClass}`}
              >
                <textarea
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  rows={5}
                  maxLength={1200}
                  placeholder="اكتب منشوراً نصياً أو فكرة تود مشاركتها مع الجميع..."
                  className="w-full bg-transparent text-center font-display text-xl font-bold placeholder:opacity-60 focus:outline-none resize-none"
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-zinc-500 dark:text-zinc-400">خلفية البطاقة</span>
                <div className="flex items-center gap-2">
                  {TEXT_THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTextTheme(t.id)}
                      aria-label={t.label}
                      className={`w-7 h-7 rounded-full ${t.className} ${
                        textTheme === t.id
                          ? 'ring-2 ring-rose-500 ring-offset-2 dark:ring-offset-[#141417]'
                          : ''
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Section Selector (if Admin created custom sections) */}
          {sections.length > 0 && (
            <div className="relative">
              <FolderOpen className="w-4 h-4 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                aria-label="اختر الخانة"
                className="w-full h-11 pr-10 pl-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm text-zinc-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500/40"
              >
                <option value="">الخلاصة العامة (بدون خانة محددة)</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    خانة: {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Optional Location */}
          <div className="relative">
            <MapPin className="w-4 h-4 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              maxLength={80}
              placeholder="إضافة موقع أو تصنيف (اختياري)"
              className="w-full h-11 pr-10 pl-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-zinc-200 dark:border-zinc-800 flex justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] px-6 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold"
          >
            {submitting ? 'جاري النشر...' : 'نشر الآن'}
          </button>
        </div>
      </form>
    </div>
  );
}
