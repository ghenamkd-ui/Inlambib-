import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCheck,
  ImagePlus,
  MessageSquarePlus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ChatConversation, ChatPeer, DirectMessage, User } from '../types';
import { fileToDataUrl, formatRelativeArabicTime } from '../utils';
import { Avatar } from './Avatar';

export type ChatWsEvent =
  | { type: 'chat:message'; message: DirectMessage; peer: ChatPeer }
  | { type: 'chat:read'; byUserId: string; readAt: number }
  | { type: 'chat:typing'; fromUserId: string; isTyping: boolean }
  | { type: 'chat:deleted'; messageId: string; peerId: string }
  | { type: 'presence:update'; userId: string; online: boolean };

interface ChatViewProps {
  currentUser: User;
  initialPeerId: string | null;
  onClearInitialPeer: () => void;
  onOpenProfile: (userId: string) => void;
  onUnreadTotalChange: (total: number) => void;
  onSendTyping: (peerId: string, isTyping: boolean) => void;
  subscribeWs: (handler: (event: ChatWsEvent) => void) => () => void;
}

export function ChatView({
  currentUser,
  initialPeerId,
  onClearInitialPeer,
  onOpenProfile,
  onUnreadTotalChange,
  onSendTyping,
  subscribeWs,
}: ChatViewProps) {
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [loadingConvs, setLoadingConvs] = useState(true);

  const [lookupInput, setLookupInput] = useState('');
  const [lookupResults, setLookupResults] = useState<ChatPeer[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupSearched, setLookupSearched] = useState(false);

  const [activePeer, setActivePeer] = useState<ChatPeer | null>(null);
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);

  const [draft, setDraft] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activePeerIdRef = useRef<string | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    activePeerIdRef.current = activePeer?.id ?? null;
  }, [activePeer]);

  // Sync unread total to parent nav badge
  useEffect(() => {
    const total = conversations.reduce((sum, c) => sum + c.unreadCount, 0);
    onUnreadTotalChange(total);
  }, [conversations, onUnreadTotalChange]);

  // Load conversations
  useEffect(() => {
    let active = true;
    setLoadingConvs(true);
    api
      .getConversations()
      .then((list) => {
        if (active) setConversations(list);
      })
      .finally(() => {
        if (active) setLoadingConvs(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const openChatWithPeer = async (peerId: string) => {
    setLoadingMessages(true);
    setPeerTyping(false);
    setError(null);
    try {
      const res = await api.getMessages(peerId);
      setActivePeer(res.peer);
      setMessages(res.messages);
      setConversations((prev) =>
        prev.map((c) => (c.peer.id === peerId ? { ...c, unreadCount: 0 } : c))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فتح المحادثة.');
    } finally {
      setLoadingMessages(false);
    }
  };

  // Open direct chat if navigated from a profile
  useEffect(() => {
    if (initialPeerId && initialPeerId !== currentUser.id) {
      void openChatWithPeer(initialPeerId);
      onClearInitialPeer();
    }
  }, [initialPeerId, currentUser.id, onClearInitialPeer]);

  // Scroll to bottom when messages update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, peerTyping]);

  // Lookup friend by account name (live debounce + form submit)
  useEffect(() => {
    const trimmed = lookupInput.trim();
    if (!trimmed) {
      setLookupResults([]);
      setLookupSearched(false);
      return;
    }
    const timer = setTimeout(() => {
      setLookupLoading(true);
      api
        .lookupChatAccounts(trimmed)
        .then((accounts) => {
          setLookupResults(accounts);
          setLookupSearched(true);
        })
        .catch(() => {
          setLookupResults([]);
        })
        .finally(() => {
          setLookupLoading(false);
        });
    }, 200);
    return () => clearTimeout(timer);
  }, [lookupInput]);

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = lookupInput.trim();
    if (!trimmed) return;
    setLookupLoading(true);
    try {
      const accounts = await api.lookupChatAccounts(trimmed);
      setLookupResults(accounts);
      setLookupSearched(true);
      // If exact name match found on submit, open chat directly
      const exact = accounts.find(
        (a) => a.username.trim().toLowerCase() === trimmed.toLowerCase()
      );
      if (exact) {
        await openChatWithPeer(exact.id);
        setLookupInput('');
        setLookupResults([]);
        setLookupSearched(false);
      }
    } finally {
      setLookupLoading(false);
    }
  };

  // Subscribe to real-time WebSocket events
  useEffect(() => {
    return subscribeWs((event) => {
      if (event.type === 'chat:message') {
        const msg = event.message;
        const peer = event.peer;
        const otherId = msg.senderId === currentUser.id ? msg.receiverId : msg.senderId;
        const isCurrentThread = activePeerIdRef.current === otherId;

        if (isCurrentThread) {
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          if (msg.senderId === otherId) {
            setPeerTyping(false);
            // Acknowledge read on server since user is actively viewing this thread
            void api.getMessages(otherId).catch(() => {});
          }
        }

        setConversations((prev) => {
          const existingIdx = prev.findIndex((c) => c.peer.id === otherId);
          const unreadDelta = !isCurrentThread && msg.senderId === otherId ? 1 : 0;
          const updatedConv: ChatConversation = {
            peer: existingIdx >= 0 ? { ...prev[existingIdx].peer, ...peer } : peer,
            lastMessage: msg,
            unreadCount:
              existingIdx >= 0
                ? isCurrentThread
                  ? 0
                  : prev[existingIdx].unreadCount + unreadDelta
                : unreadDelta,
          };
          const others = prev.filter((c) => c.peer.id !== otherId);
          return [updatedConv, ...others];
        });
      } else if (event.type === 'chat:read') {
        if (activePeerIdRef.current === event.byUserId) {
          setMessages((prev) =>
            prev.map((m) =>
              m.senderId === currentUser.id && !m.readAt
                ? { ...m, readAt: event.readAt }
                : m
            )
          );
        }
      } else if (event.type === 'chat:typing') {
        if (activePeerIdRef.current === event.fromUserId) {
          setPeerTyping(event.isTyping);
        }
      } else if (event.type === 'chat:deleted') {
        if (activePeerIdRef.current === event.peerId) {
          setMessages((prev) => prev.filter((m) => m.id !== event.messageId));
        }
      } else if (event.type === 'presence:update') {
        setConversations((prev) =>
          prev.map((c) =>
            c.peer.id === event.userId
              ? { ...c, peer: { ...c.peer, isOnline: event.online } }
              : c
          )
        );
        setActivePeer((cur) =>
          cur && cur.id === event.userId ? { ...cur, isOnline: event.online } : cur
        );
        setLookupResults((prev) =>
          prev.map((a) => (a.id === event.userId ? { ...a, isOnline: event.online } : a))
        );
      }
    });
  }, [currentUser.id, subscribeWs]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activePeer) return;
    onSendTyping(activePeer.id, Boolean(val.trim()));
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      if (activePeerIdRef.current) {
        onSendTyping(activePeerIdRef.current, false);
      }
    }, 1800);
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await fileToDataUrl(file, 10 * 1024 * 1024);
      setImageDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل الصورة.');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePeer || sending) return;
    const body = draft.trim();
    if (!body && !imageDataUrl) return;

    setSending(true);
    setError(null);
    try {
      const sent = await api.sendMessage(activePeer.id, {
        body,
        mediaDataUrl: imageDataUrl || undefined,
      });
      setDraft('');
      setImageDataUrl(null);
      onSendTyping(activePeer.id, false);
      setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      setConversations((prev) => {
        const others = prev.filter((c) => c.peer.id !== activePeer.id);
        return [{ peer: activePeer, lastMessage: sent, unreadCount: 0 }, ...others];
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الرسالة.');
    } finally {
      setSending(false);
    }
  };

  const handleDeleteMessage = async (messageId: string) => {
    await api.deleteMessage(messageId);
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  return (
    <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-3xl overflow-hidden grid grid-cols-1 md:grid-cols-[340px_1fr] h-[calc(100vh-175px)] md:h-[calc(100vh-135px)] min-h-[520px]">
      {/* Friends Search & Conversations Sidebar */}
      <aside
        className={`border-l border-zinc-200/80 dark:border-zinc-800 flex flex-col h-full overflow-hidden ${
          activePeer ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="p-4 border-b border-zinc-200/80 dark:border-zinc-800 space-y-3 shrink-0">
          <div className="flex items-center justify-between">
            <h1 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
              الدردشة مع الأصدقاء
            </h1>
          </div>

          {/* Search friend by account name */}
          <form onSubmit={handleLookupSubmit} className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              placeholder="اكتب اسم حساب صديقك ليظهر لك..."
              className="w-full h-11 pr-10 pl-16 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
            />
            {lookupInput.trim() && (
              <button
                type="submit"
                className="absolute left-1.5 top-1/2 -translate-y-1/2 px-2.5 h-8 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
              >
                بحث
              </button>
            )}
          </form>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {/* Search Results */}
          {lookupInput.trim() && (
            <div className="p-3 bg-zinc-50/70 dark:bg-zinc-900/40 space-y-2">
              <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 px-1">
                نتائج البحث عن «{lookupInput.trim()}»
              </p>
              {lookupLoading ? (
                <p className="text-xs text-zinc-500 px-1 py-2">جاري البحث...</p>
              ) : lookupResults.length === 0 && lookupSearched ? (
                <p className="text-xs text-zinc-500 px-1 py-2">
                  لا يوجد حساب مسجل بهذا الاسم.
                </p>
              ) : (
                <div className="space-y-1">
                  {lookupResults.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      onClick={() => {
                        void openChatWithPeer(acc.id);
                        setLookupInput('');
                        setLookupResults([]);
                        setLookupSearched(false);
                      }}
                      className="w-full p-2.5 rounded-xl hover:bg-white dark:hover:bg-zinc-800 flex items-center justify-between gap-3 text-right transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          name={acc.username}
                          src={acc.avatarUrl}
                          role={acc.role}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                            {acc.username}
                          </p>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">
                            {acc.isOnline ? 'متصل الآن' : acc.role === 'admin' ? 'مدير المنصة' : 'اضغط للمراسلة'}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-rose-600 shrink-0">
                        مراسلة
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Conversations List */}
          {loadingConvs ? (
            <div className="p-8 text-center text-sm text-zinc-500">جاري تحميل المحادثات...</div>
          ) : conversations.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <MessageSquarePlus className="w-8 h-8 text-zinc-400 mx-auto" />
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                لا توجد محادثات بعد
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                اكتب اسم حساب صديقك في خانة البحث بالأعلى ليظهر لك وتبدأ الدردشة الفورية معه.
              </p>
            </div>
          ) : (
            conversations.map((conv) => {
              const isSelected = activePeer?.id === conv.peer.id;
              return (
                <button
                  key={conv.peer.id}
                  type="button"
                  onClick={() => openChatWithPeer(conv.peer.id)}
                  className={`w-full p-4 flex items-center gap-3 text-right transition-colors ${
                    isSelected
                      ? 'bg-rose-50/70 dark:bg-rose-950/25'
                      : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
                  }`}
                >
                  <Avatar
                    name={conv.peer.username}
                    src={conv.peer.avatarUrl}
                    role={conv.peer.role}
                    size="md"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                        {conv.peer.username}
                      </span>
                      {conv.lastMessage && (
                        <span className="text-[11px] text-zinc-400 shrink-0">
                          {formatRelativeArabicTime(conv.lastMessage.createdAt)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {conv.lastMessage
                          ? conv.lastMessage.body || 'صورة مرفقة'
                          : conv.peer.isOnline
                          ? 'متصل الآن'
                          : 'بدء محادثة'}
                      </p>
                      {conv.unreadCount > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center tabular-nums shrink-0">
                          {conv.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Active Chat Thread */}
      <section
        className={`flex flex-col h-full overflow-hidden ${
          !activePeer ? 'hidden md:flex' : 'flex'
        }`}
      >
        {!activePeer ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center text-rose-600">
              <MessageSquarePlus className="w-7 h-7" />
            </div>
            <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
              ابدأ محادثة خاصة مع أصدقائك
            </h2>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-sm leading-relaxed">
              سجّل اسم حساب صديقك في حقل البحث وسيظهر لك مباشرة لبدء المراسلة الفورية.
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActivePeer(null)}
                  aria-label="العودة للمحادثات"
                  className="md:hidden w-10 h-10 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <ArrowRight className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenProfile(activePeer.id)}
                  className="flex items-center gap-3 min-w-0 text-right group"
                >
                  <Avatar
                    name={activePeer.username}
                    src={activePeer.avatarUrl}
                    role={activePeer.role}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-zinc-900 dark:text-white group-hover:underline truncate">
                      {activePeer.username}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {peerTyping
                        ? 'يكتب الآن...'
                        : activePeer.isOnline
                        ? 'متصل الآن'
                        : 'غير متصل حالياً'}
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {/* Messages Stream */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 bg-[#FAFAFA]/60 dark:bg-[#0A0A0B]/40">
              {loadingMessages ? (
                <div className="text-center py-10 text-sm text-zinc-500">
                  جاري تحميل الرسائل...
                </div>
              ) : messages.length === 0 ? (
                <div className="text-center py-12 text-sm text-zinc-500 dark:text-zinc-400">
                  ابدأ المحادثة مع {activePeer.username} بإرسال أول رسالة!
                </div>
              ) : (
                messages.map((msg) => {
                  const isMine = msg.senderId === currentUser.id;
                  const canDelete = isMine || currentUser.role === 'admin';
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-end gap-2 group ${
                        isMine ? 'justify-start' : 'justify-end'
                      }`}
                    >
                      <div
                        className={`max-w-[78%] sm:max-w-[68%] rounded-2xl px-4 py-2.5 space-y-1.5 ${
                          isMine
                            ? 'bg-rose-600 text-white rounded-br-sm'
                            : 'bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 rounded-bl-sm'
                        }`}
                      >
                        {msg.mediaUrl && (
                          <img
                            src={msg.mediaUrl}
                            alt="مرفق المحادثة"
                            referrerPolicy="no-referrer"
                            className="rounded-xl max-h-64 object-cover"
                          />
                        )}
                        {msg.body && (
                          <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                            {msg.body}
                          </p>
                        )}
                        <div
                          className={`flex items-center justify-end gap-1.5 text-[11px] ${
                            isMine ? 'text-rose-100' : 'text-zinc-400'
                          }`}
                        >
                          <span>{formatRelativeArabicTime(msg.createdAt)}</span>
                          {isMine &&
                            (msg.readAt ? (
                              <CheckCheck className="w-3.5 h-3.5" aria-label="تمت القراءة" />
                            ) : (
                              <Check className="w-3.5 h-3.5" aria-label="تم الإرسال" />
                            ))}
                        </div>
                      </div>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteMessage(msg.id)}
                          aria-label="حذف الرسالة"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
              {peerTyping && (
                <div className="flex justify-end">
                  <div className="px-4 py-2 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 text-xs text-zinc-500">
                    {activePeer.username} يكتب الآن...
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <div className="p-3 sm:p-4 border-t border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#141417] shrink-0 space-y-2.5">
              {error && (
                <p className="text-xs text-rose-600 dark:text-rose-400 px-1">{error}</p>
              )}

              {imageDataUrl && (
                <div className="relative inline-block">
                  <img
                    src={imageDataUrl}
                    alt="معاينة الصورة المرفقة"
                    className="h-20 w-20 object-cover rounded-xl border border-zinc-200 dark:border-zinc-700"
                  />
                  <button
                    type="button"
                    onClick={() => setImageDataUrl(null)}
                    aria-label="إزالة الصورة"
                    className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-zinc-900 text-white flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                <label
                  aria-label="إرفاق صورة"
                  className="w-11 h-11 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center justify-center cursor-pointer text-zinc-600 dark:text-zinc-300 shrink-0"
                >
                  <ImagePlus className="w-5 h-5" />
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleImagePick}
                    className="hidden"
                  />
                </label>

                <input
                  type="text"
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  maxLength={2000}
                  placeholder={`اكتب رسالة إلى ${activePeer.username}...`}
                  className="flex-1 h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                />

                <button
                  type="submit"
                  disabled={sending || (!draft.trim() && !imageDataUrl)}
                  aria-label="إرسال"
                  className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">إرسال</span>
                </button>
              </form>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
