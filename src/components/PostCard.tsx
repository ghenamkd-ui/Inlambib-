import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bookmark,
  Check,
  Heart,
  MessageCircle,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Comment, Post, User } from '../types';
import { formatRelativeArabicTime, getTextTheme } from '../utils';
import { Avatar } from './Avatar';

interface PostCardProps {
  post: Post;
  currentUser: User;
  onOpenAuthor: (authorId: string) => void;
  onOpenDetail: (post: Post) => void;
  onPostUpdated: (post: Post) => void;
  onPostDeleted: (postId: string) => void;
}

export function PostCard({
  post,
  currentUser,
  onOpenAuthor,
  onOpenDetail,
  onPostUpdated,
  onPostDeleted,
}: PostCardProps) {
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [heartBurst, setHeartBurst] = useState(false);

  const [isEditing, setIsEditing] = useState(false);
  const [editCaption, setEditCaption] = useState(post.caption);
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canManage = currentUser.id === post.authorId || currentUser.role === 'admin';
  const theme = getTextTheme(post.textTheme);

  const handleToggleLike = async () => {
    const optimisticLiked = !post.isLiked;
    onPostUpdated({
      ...post,
      isLiked: optimisticLiked,
      likesCount: post.likesCount + (optimisticLiked ? 1 : -1),
    });
    try {
      const res = await api.toggleLike(post.id);
      onPostUpdated({
        ...post,
        isLiked: res.isLiked,
        likesCount: res.likesCount,
      });
    } catch {
      onPostUpdated(post);
    }
  };

  const handleDoubleTap = () => {
    setHeartBurst(true);
    setTimeout(() => setHeartBurst(false), 650);
    if (!post.isLiked) {
      void handleToggleLike();
    }
  };

  const handleToggleSave = async () => {
    const optimisticSaved = !post.isSaved;
    onPostUpdated({ ...post, isSaved: optimisticSaved });
    try {
      const res = await api.toggleSave(post.id);
      onPostUpdated({ ...post, isSaved: res.isSaved });
    } catch {
      onPostUpdated(post);
    }
  };

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || sendingComment) return;
    setSendingComment(true);
    try {
      const newComment: Comment = await api.addComment(post.id, trimmed);
      setCommentText('');
      onPostUpdated({
        ...post,
        commentsCount: post.commentsCount + 1,
        comments: [...post.comments, newComment],
      });
    } finally {
      setSendingComment(false);
    }
  };

  const handleSaveEdit = async () => {
    const trimmed = editCaption.trim();
    if (post.kind === 'text' && !trimmed) return;
    setSavingEdit(true);
    try {
      const res = await api.updatePost(post.id, {
        caption: trimmed,
        location: post.location || undefined,
      });
      onPostUpdated({
        ...post,
        caption: res.caption,
        updatedAt: res.updatedAt,
      });
      setIsEditing(false);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.deletePost(post.id);
      onPostDeleted(post.id);
    } finally {
      setDeleting(false);
    }
  };

  const previewComments = post.comments.slice(-2);

  return (
    <article className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3.5 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onOpenAuthor(post.authorId)}
          className="flex items-center gap-3 min-w-0 text-right group"
        >
          <Avatar
            name={post.authorName}
            src={post.authorAvatar}
            role={post.authorRole}
            size="md"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm">
              <span className="font-semibold text-zinc-900 dark:text-white group-hover:underline truncate">
                {post.authorName}
              </span>
              {post.authorRole === 'admin' && (
                <>
                  <span aria-hidden="true" className="text-zinc-400">·</span>
                  <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                    مدير
                  </span>
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
              <span>{formatRelativeArabicTime(post.createdAt)}</span>
              {post.sectionName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-zinc-700 dark:text-zinc-300 truncate max-w-[140px]">
                    {post.sectionName}
                  </span>
                </>
              )}
              {post.location && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[160px]">{post.location}</span>
                </>
              )}
            </div>
          </div>
        </button>

        {canManage && (
          <div className="flex items-center gap-1 shrink-0">
            {!confirmDelete ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setEditCaption(post.caption);
                    setIsEditing((v) => !v);
                  }}
                  aria-label="تعديل المنشور"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="حذف المنشور"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  className="min-h-[36px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                >
                  {deleting ? '...' : 'تأكيد الحذف'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[36px] px-2.5 rounded-lg text-xs text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  إلغاء
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Media or Text Canvas */}
      {post.kind === 'image' && post.mediaUrl && (
        <div
          onDoubleClick={handleDoubleTap}
          className="relative bg-zinc-100 dark:bg-zinc-900 cursor-pointer select-none overflow-hidden"
        >
          <img
            src={post.mediaUrl}
            alt={post.caption || `منشور ${post.authorName}`}
            referrerPolicy="no-referrer"
            className="w-full max-h-[620px] object-cover"
          />
          <AnimatePresence>
            {heartBurst && (
              <motion.div
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1.1 }}
                exit={{ opacity: 0, scale: 1.3 }}
                transition={{ duration: 0.25 }}
                className="absolute inset-0 flex items-center justify-center pointer-events-none"
              >
                <Heart className="w-20 h-20 text-white fill-rose-500 drop-shadow-lg" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {post.kind === 'video' && post.mediaUrl && (
        <div className="bg-black">
          <video
            src={post.mediaUrl}
            controls
            playsInline
            className="w-full max-h-[600px] mx-auto"
          />
        </div>
      )}

      {post.kind === 'text' && (
        <div
          onDoubleClick={handleDoubleTap}
          className={`relative px-7 py-12 min-h-[220px] flex items-center justify-center text-center cursor-pointer select-none ${theme.className} ${theme.textClass}`}
        >
          <p className="font-display text-xl sm:text-2xl font-bold leading-relaxed whitespace-pre-wrap text-balance max-w-md">
            {post.caption}
          </p>
          <AnimatePresence>
            {heartBurst && (
              <motion.div
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 1, scale: 1.1 }}
                exit={{ opacity: 0, scale: 1.3 }}
                transition={{ duration: 0.25 }}
                className="absolute inset-0 flex items-center justify-center pointer-events-none"
              >
                <Heart className="w-20 h-20 text-white fill-rose-500 drop-shadow-lg" />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Action Bar */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleToggleLike}
            aria-label={post.isLiked ? 'إلغاء الإعجاب' : 'إعجاب'}
            className={`min-h-[44px] min-w-[44px] px-2 rounded-xl flex items-center gap-1.5 transition-colors ${
              post.isLiked
                ? 'text-rose-600'
                : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70'
            }`}
          >
            <Heart className={`w-6 h-6 ${post.isLiked ? 'fill-rose-600' : ''}`} />
            <span className="text-sm font-semibold tabular-nums">{post.likesCount}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenDetail(post)}
            aria-label="التعليقات"
            className="min-h-[44px] min-w-[44px] px-2 rounded-xl flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors"
          >
            <MessageCircle className="w-6 h-6" />
            <span className="text-sm font-semibold tabular-nums">{post.commentsCount}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleToggleSave}
          aria-label={post.isSaved ? 'إزالة من المحفوظات' : 'حفظ المنشور'}
          className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
            post.isSaved
              ? 'text-zinc-900 dark:text-white'
              : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70'
          }`}
        >
          <Bookmark className={`w-5 h-5 ${post.isSaved ? 'fill-current' : ''}`} />
        </button>
      </div>

      {/* Caption & Edit */}
      <div className="px-4 pb-3 space-y-2">
        {isEditing ? (
          <div className="flex items-start gap-2">
            <textarea
              value={editCaption}
              onChange={(e) => setEditCaption(e.target.value)}
              rows={2}
              className="flex-1 p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40 resize-none"
            />
            <button
              type="button"
              disabled={savingEdit}
              onClick={handleSaveEdit}
              aria-label="حفظ التعديل"
              className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center hover:bg-rose-700"
            >
              <Check className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              aria-label="إلغاء التعديل"
              className="w-10 h-10 rounded-xl border border-zinc-200 dark:border-zinc-800 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          post.kind !== 'text' &&
          post.caption && (
            <p className="text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap">
              <button
                type="button"
                onClick={() => onOpenAuthor(post.authorId)}
                className="font-semibold text-zinc-900 dark:text-white ml-1.5 hover:underline"
              >
                {post.authorName}
              </button>
              {post.caption}
            </p>
          )
        )}

        {/* Comments Preview */}
        {post.commentsCount > 2 && (
          <button
            type="button"
            onClick={() => onOpenDetail(post)}
            className="text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
          >
            عرض جميع التعليقات ({post.commentsCount})
          </button>
        )}

        {previewComments.length > 0 && (
          <div className="space-y-1">
            {previewComments.map((c) => (
              <div key={c.id} className="text-sm text-zinc-700 dark:text-zinc-300 leading-snug">
                <button
                  type="button"
                  onClick={() => onOpenAuthor(c.authorId)}
                  className="font-semibold text-zinc-900 dark:text-white ml-1.5 hover:underline"
                >
                  {c.authorName}
                </button>
                <span>{c.body}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Inline Quick Comment */}
      <form
        onSubmit={handleSendComment}
        className="px-4 py-2.5 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center gap-2"
      >
        <input
          type="text"
          value={commentText}
          onChange={(e) => setCommentText(e.target.value)}
          maxLength={600}
          placeholder="أضف تعليقاً..."
          className="flex-1 h-10 bg-transparent text-sm text-zinc-900 dark:text-white placeholder:text-zinc-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={!commentText.trim() || sendingComment}
          className="min-h-[38px] px-3 rounded-lg text-sm font-semibold text-rose-600 hover:text-rose-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
        >
          نشر
        </button>
      </form>
    </article>
  );
}
