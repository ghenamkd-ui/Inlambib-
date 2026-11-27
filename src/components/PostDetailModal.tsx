import { useEffect, useState } from 'react';
import { Bookmark, Heart, Send, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { Post, User } from '../types';
import { formatRelativeArabicTime, getTextTheme } from '../utils';
import { Avatar } from './Avatar';

interface PostDetailModalProps {
  post: Post;
  currentUser: User;
  onClose: () => void;
  onOpenAuthor: (authorId: string) => void;
  onPostUpdated: (post: Post) => void;
  onPostDeleted: (postId: string) => void;
}

export function PostDetailModal({
  post,
  currentUser,
  onClose,
  onOpenAuthor,
  onPostUpdated,
  onPostDeleted,
}: PostDetailModalProps) {
  const [commentText, setCommentText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const theme = getTextTheme(post.textTheme);

  const handleToggleLike = async () => {
    const res = await api.toggleLike(post.id);
    onPostUpdated({ ...post, isLiked: res.isLiked, likesCount: res.likesCount });
  };

  const handleToggleSave = async () => {
    const res = await api.toggleSave(post.id);
    onPostUpdated({ ...post, isSaved: res.isSaved });
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || sending) return;
    setSending(true);
    try {
      const created = await api.addComment(post.id, trimmed);
      setCommentText('');
      onPostUpdated({
        ...post,
        commentsCount: post.commentsCount + 1,
        comments: [...post.comments, created],
      });
    } finally {
      setSending(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    await api.deleteComment(commentId);
    onPostUpdated({
      ...post,
      commentsCount: Math.max(0, post.commentsCount - 1),
      comments: post.comments.filter((c) => c.id !== commentId),
    });
  };

  const handleDeletePost = async () => {
    await api.deletePost(post.id);
    onPostDeleted(post.id);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="تفاصيل المنشور"
    >
      <div className="w-full max-w-4xl bg-white dark:bg-[#141417] border border-zinc-200 dark:border-zinc-800 rounded-3xl overflow-hidden shadow-2xl grid grid-cols-1 md:grid-cols-[1.15fr_1fr] max-h-[90vh]">
        {/* Media Column */}
        <div className="bg-zinc-950 flex items-center justify-center min-h-[260px] max-h-[55vh] md:max-h-[90vh] overflow-hidden">
          {post.kind === 'image' && post.mediaUrl && (
            <img
              src={post.mediaUrl}
              alt={post.caption || post.authorName}
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          )}
          {post.kind === 'video' && post.mediaUrl && (
            <video src={post.mediaUrl} controls playsInline className="w-full h-full object-contain" />
          )}
          {post.kind === 'text' && (
            <div
              className={`w-full h-full min-h-[300px] p-8 flex items-center justify-center text-center ${theme.className} ${theme.textClass}`}
            >
              <p className="font-display text-2xl font-bold leading-relaxed whitespace-pre-wrap text-balance">
                {post.caption}
              </p>
            </div>
          )}
        </div>

        {/* Comments & Info Column */}
        <div className="flex flex-col h-full max-h-[55vh] md:max-h-[90vh] border-r border-zinc-200 dark:border-zinc-800">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAuthor(post.authorId);
              }}
              className="flex items-center gap-2.5 min-w-0 text-right"
            >
              <Avatar
                name={post.authorName}
                src={post.authorAvatar}
                role={post.authorRole}
                size="sm"
              />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                  {post.authorName}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {formatRelativeArabicTime(post.createdAt)}
                  {post.sectionName ? ` · ${post.sectionName}` : ''}
                  {post.location ? ` · ${post.location}` : ''}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {(currentUser.id === post.authorId || currentUser.role === 'admin') && (
                <button
                  type="button"
                  onClick={handleDeletePost}
                  aria-label="حذف المنشور"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {post.kind !== 'text' && post.caption && (
              <div className="flex items-start gap-2.5 pb-4 border-b border-zinc-100 dark:border-zinc-800/80">
                <Avatar
                  name={post.authorName}
                  src={post.authorAvatar}
                  role={post.authorRole}
                  size="xs"
                />
                <p className="text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-wrap">
                  <span className="font-semibold text-zinc-900 dark:text-white ml-1.5">
                    {post.authorName}
                  </span>
                  {post.caption}
                </p>
              </div>
            )}

            {post.comments.length === 0 ? (
              <p className="text-sm text-zinc-500 dark:text-zinc-400 text-center py-8">
                لا توجد تعليقات بعد. كن أول من يعلّق!
              </p>
            ) : (
              <div className="space-y-3.5">
                {post.comments.map((comment) => {
                  const canDeleteComment =
                    currentUser.id === comment.authorId || currentUser.role === 'admin';
                  return (
                    <div key={comment.id} className="flex items-start justify-between gap-2 group">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Avatar
                          name={comment.authorName}
                          src={comment.authorAvatar}
                          role={comment.authorRole}
                          size="xs"
                        />
                        <div className="min-w-0">
                          <p className="text-sm text-zinc-800 dark:text-zinc-200 leading-snug">
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                onOpenAuthor(comment.authorId);
                              }}
                              className="font-semibold text-zinc-900 dark:text-white ml-1.5 hover:underline"
                            >
                              {comment.authorName}
                            </button>
                            {comment.body}
                          </p>
                          <span className="text-[11px] text-zinc-400">
                            {formatRelativeArabicTime(comment.createdAt)}
                          </span>
                        </div>
                      </div>
                      {canDeleteComment && (
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(comment.id)}
                          aria-label="حذف التعليق"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-600 opacity-70 hover:opacity-100 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-zinc-200 dark:border-zinc-800 p-4 space-y-3 shrink-0">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={handleToggleLike}
                className={`min-h-[40px] flex items-center gap-1.5 text-sm font-semibold ${
                  post.isLiked ? 'text-rose-600' : 'text-zinc-700 dark:text-zinc-300'
                }`}
              >
                <Heart className={`w-5 h-5 ${post.isLiked ? 'fill-rose-600' : ''}`} />
                <span className="tabular-nums">{post.likesCount} إعجاب</span>
              </button>
              <button
                type="button"
                onClick={handleToggleSave}
                aria-label={post.isSaved ? 'إزالة من المحفوظات' : 'حفظ المنشور'}
                className="min-h-[40px] px-2 flex items-center text-zinc-700 dark:text-zinc-300"
              >
                <Bookmark className={`w-5 h-5 ${post.isSaved ? 'fill-current' : ''}`} />
              </button>
            </div>

            <form onSubmit={handleAddComment} className="flex items-center gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                maxLength={600}
                placeholder="اكتب تعليقاً..."
                className="flex-1 h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
              />
              <button
                type="submit"
                disabled={!commentText.trim() || sending}
                aria-label="إرسال التعليق"
                className="w-11 h-11 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white flex items-center justify-center shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
