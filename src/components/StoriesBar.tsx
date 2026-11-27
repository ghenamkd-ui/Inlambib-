import { Plus } from 'lucide-react';
import type { StoryGroup, User } from '../types';
import { Avatar } from './Avatar';

interface StoriesBarProps {
  currentUser: User;
  groups: StoryGroup[];
  onAddStory: () => void;
  onOpenGroup: (groupIndex: number) => void;
}

export function StoriesBar({
  currentUser,
  groups,
  onAddStory,
  onOpenGroup,
}: StoriesBarProps) {
  const myGroupIndex = groups.findIndex((g) => g.authorId === currentUser.id);
  const myGroup = myGroupIndex >= 0 ? groups[myGroupIndex] : null;
  const otherGroups = groups
    .map((group, index) => ({ group, index }))
    .filter(({ group }) => group.authorId !== currentUser.id);

  return (
    <section
      aria-label="القصص واللحظات"
      className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4"
    >
      <div className="flex items-center gap-4 overflow-x-auto no-scrollbar pb-1">
        {/* Current User Story / Add Story */}
        <div className="flex flex-col items-center gap-1.5 shrink-0 w-16">
          <div className="relative">
            <button
              type="button"
              onClick={() => (myGroup ? onOpenGroup(myGroupIndex) : onAddStory())}
              className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
              aria-label={myGroup ? 'عرض قصتي' : 'إضافة قصة جديدة'}
            >
              <Avatar
                name={currentUser.username}
                src={currentUser.avatarUrl}
                role={currentUser.role}
                size="lg"
                hasStoryRing={Boolean(myGroup)}
              />
            </button>
            <button
              type="button"
              onClick={onAddStory}
              aria-label="إضافة قصة"
              className="absolute -bottom-0.5 -left-0.5 w-6 h-6 rounded-full bg-rose-600 text-white border-2 border-white dark:border-[#141417] flex items-center justify-center hover:bg-rose-700 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <span className="text-xs text-zinc-700 dark:text-zinc-300 truncate max-w-full">
            قصتك
          </span>
        </div>

        {/* Other Users' Active Stories */}
        {otherGroups.map(({ group, index }) => (
          <button
            key={group.authorId}
            type="button"
            onClick={() => onOpenGroup(index)}
            className="flex flex-col items-center gap-1.5 shrink-0 w-16 group focus-visible:outline-none"
          >
            <div className="transition-transform group-hover:scale-[1.03]">
              <Avatar
                name={group.authorName}
                src={group.authorAvatar}
                role={group.authorRole}
                size="lg"
                hasStoryRing
              />
            </div>
            <span className="text-xs text-zinc-700 dark:text-zinc-300 truncate max-w-full">
              {group.authorName}
            </span>
          </button>
        ))}

        {groups.length === 0 && (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 pr-2">
            شارك لحظة سريعة لمدة 24 ساعة لتظهر هنا لجميع الأعضاء.
          </p>
        )}
      </div>
    </section>
  );
}
