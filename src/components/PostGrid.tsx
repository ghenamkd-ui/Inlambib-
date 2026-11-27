import { Film, Heart, MessageCircle } from 'lucide-react';
import type { Post } from '../types';
import { getTextTheme } from '../utils';

interface PostGridProps {
  posts: Post[];
  emptyMessage: string;
  onSelectPost: (post: Post) => void;
}

export function PostGrid({ posts, emptyMessage, onSelectPost }: PostGridProps) {
  if (posts.length === 0) {
    return (
      <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-12 text-center">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-3 gap-1.5 sm:gap-4">
      {posts.map((post) => {
        const theme = getTextTheme(post.textTheme);
        return (
          <button
            key={post.id}
            type="button"
            onClick={() => onSelectPost(post)}
            className="group relative aspect-square rounded-xl sm:rounded-2xl overflow-hidden bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/60 dark:border-zinc-800/80 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            {post.kind === 'image' && post.mediaUrl && (
              <img
                src={post.mediaUrl}
                alt={post.caption || post.authorName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
            )}

            {post.kind === 'video' && post.mediaUrl && (
              <>
                <video
                  src={post.mediaUrl}
                  muted
                  playsInline
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-2.5 left-2.5 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center">
                  <Film className="w-3.5 h-3.5" />
                </div>
              </>
            )}

            {post.kind === 'text' && (
              <div
                className={`w-full h-full p-3 sm:p-5 flex items-center justify-center text-center ${theme.className} ${theme.textClass}`}
              >
                <p className="font-display text-xs sm:text-sm font-bold line-clamp-4 leading-relaxed">
                  {post.caption}
                </p>
              </div>
            )}

            {/* Hover Scrim with Tabular Counts */}
            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-4 text-white">
              <span className="flex items-center gap-1 text-sm font-semibold tabular-nums">
                <Heart className="w-4 h-4 fill-white" />
                {post.likesCount}
              </span>
              <span className="flex items-center gap-1 text-sm font-semibold tabular-nums">
                <MessageCircle className="w-4 h-4 fill-white" />
                {post.commentsCount}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
