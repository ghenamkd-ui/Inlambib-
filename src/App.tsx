import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Compass,
  Home,
  LogOut,
  MessageCircle,
  Moon,
  PlusSquare,
  Search,
  ShieldCheck,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { api, getAuthToken } from './api';
import { AdminDashboard } from './components/AdminDashboard';
import { APP_ICON_URL, AuthGate } from './components/AuthGate';
import { Avatar } from './components/Avatar';
import { ChatView } from './components/ChatView';
import type { ChatWsEvent } from './components/ChatView';
import { CreatePostModal } from './components/CreatePostModal';
import { PostCard } from './components/PostCard';
import { PostDetailModal } from './components/PostDetailModal';
import { PostGrid } from './components/PostGrid';
import { ProfileView } from './components/ProfileView';
import { StoriesBar } from './components/StoriesBar';
import { CreateStoryModal, StoryViewerModal } from './components/StoryViewerModal';
import type { CustomSection, Post, StoryGroup, User } from './types';

type ActiveTab = 'home' | 'explore' | 'chat' | 'profile' | 'admin';
type MediaFilter = 'all' | 'image' | 'video' | 'text';

export default function App() {
  const [isDark, setIsDark] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const [viewedProfileId, setViewedProfileId] = useState<string | null>(null);

  const [posts, setPosts] = useState<Post[]>([]);
  const [stories, setStories] = useState<StoryGroup[]>([]);
  const [sections, setSections] = useState<CustomSection[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [loadingFeed, setLoadingFeed] = useState(false);

  const [filter, setFilter] = useState<MediaFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Chat & Real-time WebSocket states
  const [chatInitialPeerId, setChatInitialPeerId] = useState<string | null>(null);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const wsListenersRef = useRef<Set<(event: ChatWsEvent) => void>>(new Set());
  const activeTabRef = useRef<ActiveTab>(activeTab);

  // Modals
  const [showCreatePost, setShowCreatePost] = useState(false);
  const [showCreateStory, setShowCreateStory] = useState(false);
  const [activeStoryGroupIdx, setActiveStoryGroupIdx] = useState<number | null>(null);
  const [detailPost, setDetailPost] = useState<Post | null>(null);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  // Persistent authenticated WebSocket with graceful fallback to HTTP polling on serverless hosts
  useEffect(() => {
    if (!currentUser) {
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let hadConnected = false;
    let failCount = 0;

    // Fetch initial unread total (direct + groups)
    Promise.all([api.getConversations(), api.getGroups()])
      .then(([convs, grps]) => {
        if (!cancelled) {
          const directUnread = convs.reduce((sum, c) => sum + c.unreadCount, 0);
          const groupUnread = grps.reduce((sum, g) => sum + g.unreadCount, 0);
          setUnreadMessagesCount(directUnread + groupUnread);
        }
      })
      .catch(() => {});

    const connect = () => {
      if (cancelled) return;
      const token = getAuthToken();
      if (!token) return;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        attempt = 0;
        socket.send(JSON.stringify({ type: 'auth', token }));
      };

      socket.onmessage = (e) => {
        try {
          const raw = JSON.parse(e.data) as
            | ChatWsEvent
            | { type: 'auth:ok' }
            | { type: 'sections:updated' };
          if (raw.type === 'auth:ok') {
            hadConnected = true;
            failCount = 0;
            setWsConnected(true);
            return;
          }
          if (raw.type === 'sections:updated') {
            void loadSections();
            setRefreshSignal((s) => s + 1);
            return;
          }
          const event = raw as ChatWsEvent;
          if (
            (event.type === 'chat:message' || event.type === 'group:message') &&
            event.message.senderId !== currentUser.id &&
            activeTabRef.current !== 'chat'
          ) {
            setUnreadMessagesCount((c) => c + 1);
          }
          for (const listener of wsListenersRef.current) {
            listener(event);
          }
        } catch {
          // Ignore malformed message
        }
      };

      socket.onclose = () => {
        if (wsRef.current === socket) wsRef.current = null;
        setWsConnected(false);
        if (!cancelled) {
          if (!hadConnected) {
            failCount += 1;
            // On serverless platforms (e.g. Vercel) /ws is unavailable; stop WS retries and rely on polling
            if (failCount >= 2) return;
          }
          const delay = Math.min(15000, 1000 * Math.pow(2, attempt));
          attempt += 1;
          reconnectTimer = setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
      setWsConnected(false);
    };
  }, [currentUser]);

  const subscribeWs = useCallback((handler: (event: ChatWsEvent) => void) => {
    wsListenersRef.current.add(handler);
    return () => {
      wsListenersRef.current.delete(handler);
    };
  }, []);

  const sendTypingEvent = useCallback((peerId: string, isTyping: boolean) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'chat:typing', peerId, isTyping }));
    }
  }, []);

  const sendGroupTypingEvent = useCallback((groupId: string, isTyping: boolean) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'group:typing', groupId, isTyping }));
    }
  }, []);

  const loadSections = useCallback(async () => {
    if (!currentUser) return;
    try {
      const list = await api.getSections();
      setSections(list);
      setSelectedSectionId((cur) => (cur && !list.some((s) => s.id === cur) ? null : cur));
    } catch {
      // Ignore transient section fetch error
    }
  }, [currentUser]);

  const loadFeedData = useCallback(async () => {
    if (!currentUser) return;
    setLoadingFeed(true);
    try {
      const [fetchedPosts, fetchedStories] = await Promise.all([
        api.getPosts({ filter, q: searchQuery, sectionId: selectedSectionId || undefined }),
        api.getStories(),
      ]);
      setPosts(fetchedPosts);
      setStories(fetchedStories);
    } finally {
      setLoadingFeed(false);
    }
  }, [currentUser, filter, searchQuery, selectedSectionId]);

  useEffect(() => {
    void loadSections();
  }, [loadSections]);

  useEffect(() => {
    void loadFeedData();
  }, [loadFeedData, refreshSignal]);

  // Lightweight polling fallback when WebSocket is unavailable (e.g. Vercel serverless)
  useEffect(() => {
    if (!currentUser || wsConnected) return;
    let tick = 0;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      tick += 1;
      if (activeTabRef.current !== 'chat') {
        Promise.all([api.getConversations(), api.getGroups()])
          .then(([convs, grps]) => {
            const directUnread = convs.reduce((sum, c) => sum + c.unreadCount, 0);
            const groupUnread = grps.reduce((sum, g) => sum + g.unreadCount, 0);
            setUnreadMessagesCount(directUnread + groupUnread);
          })
          .catch(() => {});
      }
      if (tick % 3 === 0) {
        void loadSections();
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [currentUser, wsConnected, loadSections]);

  const handleAuthenticated = (user: User) => {
    setCurrentUser(user);
    setSelectedSectionId(null);
    setActiveTab('home');
    setViewedProfileId(null);
  };

  const handleLogout = async () => {
    await api.logout();
    setCurrentUser(null);
    setPosts([]);
    setStories([]);
    setSections([]);
    setSelectedSectionId(null);
    setDetailPost(null);
    setUnreadMessagesCount(0);
    setChatInitialPeerId(null);
    setActiveTab('home');
    setViewedProfileId(null);
  };

  const handleOpenAuthor = (authorId: string) => {
    setViewedProfileId(authorId);
    setActiveTab('profile');
  };

  const handleMessageUser = (peerId: string) => {
    setChatInitialPeerId(peerId);
    setActiveTab('chat');
  };

  const handlePostUpdated = (updated: Post) => {
    setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setDetailPost((cur) => (cur && cur.id === updated.id ? updated : cur));
    setRefreshSignal((s) => s + 1);
  };

  const handlePostDeleted = (postId: string) => {
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    setDetailPost((cur) => (cur && cur.id === postId ? null : cur));
    void loadSections();
    setRefreshSignal((s) => s + 1);
  };

  const handlePostCreated = (created: Post) => {
    if (!selectedSectionId || created.sectionId === selectedSectionId) {
      setPosts((prev) => [created, ...prev]);
    } else {
      setSelectedSectionId(created.sectionId ?? null);
    }
    setActiveTab('home');
    void loadSections();
    setRefreshSignal((s) => s + 1);
  };

  if (!currentUser) {
    return (
      <AuthGate
        onAuthenticated={handleAuthenticated}
        isDark={isDark}
        onToggleTheme={() => setIsDark((d) => !d)}
      />
    );
  }

  const profileTargetId = viewedProfileId ?? currentUser.id;
  const isAdmin = currentUser.role === 'admin';

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#0A0A0B] text-zinc-900 dark:text-zinc-100 pb-20 md:pb-12">
      {/* Desktop Top Bar (3-zone contract) */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-[#141417]/90 backdrop-blur-md border-b border-zinc-200/80 dark:border-zinc-800">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark + App Icon */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('home');
              setViewedProfileId(null);
            }}
            className="inline-flex items-center gap-2.5 font-display text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <img
              src={APP_ICON_URL}
              alt="شعار inlambib"
              className="w-8 h-8 rounded-lg object-cover border border-zinc-200/80 dark:border-zinc-800 shrink-0"
            />
            <span>inlambib</span>
          </button>

          {/* Zone 2: Clean Single-Line Nav Links (Desktop) */}
          <nav
            aria-label="التنقل الرئيسي"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => {
                setActiveTab('home');
                setViewedProfileId(null);
              }}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                activeTab === 'home'
                  ? 'border-rose-600 text-zinc-900 dark:text-white font-semibold'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              الرئيسية
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('explore');
                setViewedProfileId(null);
              }}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                activeTab === 'explore'
                  ? 'border-rose-600 text-zinc-900 dark:text-white font-semibold'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              استكشاف
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('chat');
                setViewedProfileId(null);
              }}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 inline-flex items-center gap-1.5 ${
                activeTab === 'chat'
                  ? 'border-rose-600 text-zinc-900 dark:text-white font-semibold'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <span>الدردشة</span>
              {unreadMessagesCount > 0 && (
                <span className="text-xs font-bold text-rose-600 tabular-nums">
                  ({unreadMessagesCount})
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setViewedProfileId(currentUser.id);
                setActiveTab('profile');
              }}
              className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                activeTab === 'profile' && profileTargetId === currentUser.id
                  ? 'border-rose-600 text-zinc-900 dark:text-white font-semibold'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              حسابي
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('admin');
                  setViewedProfileId(null);
                }}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                  activeTab === 'admin'
                    ? 'border-rose-600 text-zinc-900 dark:text-white font-semibold'
                    : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                إدارة الأعضاء
              </button>
            )}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('admin');
                  setViewedProfileId(null);
                }}
                aria-label="إدارة الأعضاء"
                className="md:hidden min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-4 h-4 text-rose-600" />
                <span>الإدارة</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowCreatePost(true)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <PlusSquare className="w-4 h-4" />
              <span>نشر جديد</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-6">
        {(activeTab === 'home' || activeTab === 'explore') && (
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_310px] gap-8 items-start">
            {/* Primary Column */}
            <div className="space-y-5 min-w-0">
              {activeTab === 'home' && (
                <StoriesBar
                  currentUser={currentUser}
                  groups={stories}
                  onAddStory={() => setShowCreateStory(true)}
                  onOpenGroup={(idx) => setActiveStoryGroupIdx(idx)}
                />
              )}

              {sections.length > 0 && (
                <div className="space-y-2">
                  <div
                    role="tablist"
                    aria-label="خانات المنصة"
                    className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedSectionId(null)}
                      className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                        selectedSectionId === null
                          ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 border-zinc-900 dark:border-white'
                          : 'bg-white dark:bg-[#141417] text-zinc-700 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                      }`}
                    >
                      كل الخانات
                    </button>
                    {sections.map((section) => {
                      const active = selectedSectionId === section.id;
                      return (
                        <button
                          key={section.id}
                          type="button"
                          onClick={() => setSelectedSectionId(section.id)}
                          className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                            active
                              ? 'bg-rose-600 text-white border-rose-600'
                              : 'bg-white dark:bg-[#141417] text-zinc-700 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                          }`}
                        >
                          <span>{section.name}</span>
                          <span
                            className={`text-[11px] tabular-nums ${
                              active ? 'text-rose-100' : 'text-zinc-400'
                            }`}
                          >
                            {section.postCount}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {selectedSectionId &&
                    (() => {
                      const currentSection = sections.find((s) => s.id === selectedSectionId);
                      return currentSection?.description ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 px-1">
                          {currentSection.name} · {currentSection.description}
                        </p>
                      ) : null;
                    })()}
                </div>
              )}

              {/* Search & Segmented Filter Tabs */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-zinc-200/70 dark:bg-zinc-900 rounded-xl w-fit">
                  {(
                    [
                      { id: 'all', label: 'الكل' },
                      { id: 'image', label: 'صور' },
                      { id: 'video', label: 'فيديو' },
                      { id: 'text', label: 'نصوص' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFilter(item.id)}
                      className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        filter === item.id
                          ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                          : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {activeTab === 'explore' && (
                  <div className="relative flex-1 sm:max-w-xs">
                    <Search className="w-4 h-4 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ابحث في المنشورات أو الأسماء..."
                      className="w-full h-10 pr-10 pl-4 rounded-xl bg-white dark:bg-[#141417] border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                    />
                  </div>
                )}
              </div>

              {/* Feed or Explore Grid */}
              {loadingFeed && posts.length === 0 ? (
                <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-12 text-center text-sm text-zinc-500">
                  جاري تحميل المنشورات...
                </div>
              ) : activeTab === 'home' ? (
                posts.length === 0 ? (
                  <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-12 text-center space-y-3">
                    <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                      الخلاصة هادئة الآن
                    </h2>
                    <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto">
                      كن أول من يشارك صورة أو فيديو أو فكرة مع الأعضاء في المنصة.
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowCreatePost(true)}
                      className="min-h-[44px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-2"
                    >
                      <PlusSquare className="w-4 h-4" />
                      <span>أنشئ أول منشور</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-5">
                    {posts.map((post) => (
                      <PostCard
                        key={post.id}
                        post={post}
                        currentUser={currentUser}
                        onOpenAuthor={handleOpenAuthor}
                        onOpenDetail={setDetailPost}
                        onPostUpdated={handlePostUpdated}
                        onPostDeleted={handlePostDeleted}
                      />
                    ))}
                  </div>
                )
              ) : (
                <PostGrid
                  posts={posts}
                  emptyMessage="لا توجد منشورات مطابقة لبحثك حالياً."
                  onSelectPost={setDetailPost}
                />
              )}
            </div>

            {/* Desktop Sidebar */}
            <aside className="hidden lg:block sticky top-24 space-y-5">
              {/* Account Card */}
              <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 space-y-4">
                <button
                  type="button"
                  onClick={() => {
                    setViewedProfileId(currentUser.id);
                    setActiveTab('profile');
                  }}
                  className="w-full flex items-center gap-3 text-right group"
                >
                  <Avatar
                    name={currentUser.username}
                    src={currentUser.avatarUrl}
                    role={currentUser.role}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-zinc-900 dark:text-white truncate group-hover:underline">
                      {currentUser.username}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {isAdmin ? 'مدير المنصة · صلاحيات كاملة' : 'عضو مسجل'}
                    </p>
                  </div>
                </button>

                <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setIsDark((d) => !d)}
                    className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5"
                  >
                    {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                    <span>{isDark ? 'نهاري' : 'ليلي'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>خروج</span>
                  </button>
                </div>
              </div>

              {/* Admin Quick Link Card */}
              {isAdmin && (
                <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-bold text-zinc-900 dark:text-white">
                    <ShieldCheck className="w-4 h-4 text-rose-600" />
                    <span>لوحة المدير</span>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    يمكنك إضافة أي مستخدم جديد بكتابة اسمه فقط والاطلاع على قائمة الأعضاء المسجلين.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('admin')}
                    className="w-full min-h-[42px] rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    فتح إدارة الأعضاء
                  </button>
                </div>
              )}

              {/* Quick Create Card */}
              <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 space-y-3">
                <h3 className="font-display text-sm font-bold text-zinc-900 dark:text-white">
                  شارك أي شيء الآن
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  انشر صوراً، مقاطع فيديو، بطاقات نصية، أو قصصاً سريعة تدوم 24 ساعة.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreatePost(true)}
                    className="min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                  >
                    منشور جديد
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCreateStory(true)}
                    className="min-h-[40px] rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold"
                  >
                    قصة سريعة
                  </button>
                </div>
              </div>
            </aside>
          </div>
        )}

        {activeTab === 'chat' && (
          <ChatView
            currentUser={currentUser}
            initialPeerId={chatInitialPeerId}
            onClearInitialPeer={() => setChatInitialPeerId(null)}
            onOpenProfile={handleOpenAuthor}
            onUnreadTotalChange={setUnreadMessagesCount}
            onSendTyping={sendTypingEvent}
            onSendGroupTyping={sendGroupTypingEvent}
            subscribeWs={subscribeWs}
            wsConnected={wsConnected}
          />
        )}

        {activeTab === 'profile' && (
          <div className="max-w-4xl mx-auto space-y-4">
            <ProfileView
              profileUserId={profileTargetId}
              currentUser={currentUser}
              onUserUpdated={setCurrentUser}
              onSelectPost={setDetailPost}
              onMessageUser={handleMessageUser}
              onBack={() => {
                setViewedProfileId(null);
                setActiveTab('home');
              }}
              refreshSignal={refreshSignal}
            />

            {profileTargetId === currentUser.id && (
              <div className="lg:hidden flex items-center justify-between gap-3 bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-4">
                <button
                  type="button"
                  onClick={() => setIsDark((d) => !d)}
                  className="min-h-[42px] px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-semibold inline-flex items-center gap-2"
                >
                  {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  <span>{isDark ? 'الوضع النهاري' : 'الوضع الليلي'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="min-h-[42px] px-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 text-xs font-semibold inline-flex items-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>تسجيل الخروج</span>
                </button>
              </div>
            )}
          </div>
        )}

        {activeTab === 'admin' && isAdmin && (
          <div className="max-w-4xl mx-auto">
            <AdminDashboard
              onMembersChanged={() => setRefreshSignal((s) => s + 1)}
              onSectionsChanged={() => {
                void loadSections();
                setRefreshSignal((s) => s + 1);
              }}
            />
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="شريط التنقل السفلي"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-white/95 dark:bg-[#141417]/95 backdrop-blur-md border-t border-zinc-200 dark:border-zinc-800"
      >
        <div className="h-full grid grid-cols-5 items-center">
          <button
            type="button"
            onClick={() => {
              setActiveTab('home');
              setViewedProfileId(null);
            }}
            className={`h-full flex flex-col items-center justify-center gap-1 ${
              activeTab === 'home' ? 'text-rose-600' : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[11px] font-medium">الرئيسية</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('explore');
              setViewedProfileId(null);
            }}
            className={`h-full flex flex-col items-center justify-center gap-1 ${
              activeTab === 'explore' ? 'text-rose-600' : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <Compass className="w-5 h-5" />
            <span className="text-[11px] font-medium">استكشاف</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCreatePost(true)}
            className="h-full flex flex-col items-center justify-center gap-1 text-zinc-700 dark:text-zinc-200"
          >
            <PlusSquare className="w-5 h-5 text-rose-600" />
            <span className="text-[11px] font-medium">نشر</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('chat');
              setViewedProfileId(null);
            }}
            className={`relative h-full flex flex-col items-center justify-center gap-1 ${
              activeTab === 'chat' ? 'text-rose-600' : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <div className="relative">
              <MessageCircle className="w-5 h-5" />
              {unreadMessagesCount > 0 && (
                <span className="absolute -top-1.5 -left-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadMessagesCount}
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium">الدردشة</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setViewedProfileId(currentUser.id);
              setActiveTab('profile');
            }}
            className={`h-full flex flex-col items-center justify-center gap-1 ${
              activeTab === 'profile' ? 'text-rose-600' : 'text-zinc-500 dark:text-zinc-400'
            }`}
          >
            <UserIcon className="w-5 h-5" />
            <span className="text-[11px] font-medium">حسابي</span>
          </button>
        </div>
      </nav>

      {/* Modals */}
      {showCreatePost && (
        <CreatePostModal
          sections={sections}
          defaultSectionId={selectedSectionId}
          onClose={() => setShowCreatePost(false)}
          onCreated={handlePostCreated}
        />
      )}

      {showCreateStory && (
        <CreateStoryModal
          onClose={() => setShowCreateStory(false)}
          onCreated={() => setRefreshSignal((s) => s + 1)}
        />
      )}

      {activeStoryGroupIdx !== null && (
        <StoryViewerModal
          groups={stories}
          initialGroupIndex={activeStoryGroupIdx}
          currentUser={currentUser}
          onClose={() => setActiveStoryGroupIdx(null)}
          onChanged={() => setRefreshSignal((s) => s + 1)}
        />
      )}

      {detailPost && (
        <PostDetailModal
          post={detailPost}
          currentUser={currentUser}
          onClose={() => setDetailPost(null)}
          onOpenAuthor={handleOpenAuthor}
          onPostUpdated={handlePostUpdated}
          onPostDeleted={handlePostDeleted}
        />
      )}
    </div>
  );
}
