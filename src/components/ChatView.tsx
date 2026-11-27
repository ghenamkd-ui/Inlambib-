import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCheck,
  ImagePlus,
  LogOut,
  MessageSquarePlus,
  Plus,
  Search,
  Send,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  ChatConversation,
  ChatGroup,
  ChatGroupMember,
  ChatPeer,
  DirectMessage,
  GroupMessage,
  User,
} from '../types';
import { fileToDataUrl, formatRelativeArabicTime } from '../utils';
import { Avatar } from './Avatar';

export type ChatWsEvent =
  | { type: 'chat:message'; message: DirectMessage; peer: ChatPeer }
  | { type: 'chat:read'; byUserId: string; readAt: number }
  | { type: 'chat:typing'; fromUserId: string; isTyping: boolean }
  | { type: 'chat:deleted'; messageId: string; peerId: string }
  | { type: 'presence:update'; userId: string; online: boolean }
  | { type: 'group:message'; groupId: string; message: GroupMessage }
  | {
      type: 'group:typing';
      groupId: string;
      fromUserId: string;
      fromUsername: string;
      isTyping: boolean;
    }
  | { type: 'group:msg_deleted'; groupId: string; messageId: string }
  | { type: 'group:updated'; groupId: string }
  | { type: 'group:removed'; groupId: string };

interface ChatViewProps {
  currentUser: User;
  initialPeerId: string | null;
  onClearInitialPeer: () => void;
  onOpenProfile: (userId: string) => void;
  onUnreadTotalChange: (total: number) => void;
  onSendTyping: (peerId: string, isTyping: boolean) => void;
  onSendGroupTyping: (groupId: string, isTyping: boolean) => void;
  subscribeWs: (handler: (event: ChatWsEvent) => void) => () => void;
  wsConnected: boolean;
}

type SidebarMode = 'direct' | 'groups';

export function ChatView({
  currentUser,
  initialPeerId,
  onClearInitialPeer,
  onOpenProfile,
  onUnreadTotalChange,
  onSendTyping,
  onSendGroupTyping,
  subscribeWs,
  wsConnected,
}: ChatViewProps) {
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>('direct');

  // Direct conversations state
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

  // Group chats state
  const [groups, setGroups] = useState<ChatGroup[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [activeGroup, setActiveGroup] = useState<ChatGroup | null>(null);
  const [groupMembers, setGroupMembers] = useState<ChatGroupMember[]>([]);
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([]);
  const [loadingGroupMessages, setLoadingGroupMessages] = useState(false);
  const [groupTypingUsers, setGroupTypingUsers] = useState<Record<string, string>>({});

  // Create group modal
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [availableMembers, setAvailableMembers] = useState<ChatPeer[]>([]);
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [createGroupError, setCreateGroupError] = useState<string | null>(null);

  // Group info/members modal
  const [showGroupMembersModal, setShowGroupMembersModal] = useState(false);
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteCandidates, setInviteCandidates] = useState<ChatPeer[]>([]);
  const [groupActionBusy, setGroupActionBusy] = useState(false);
  const [groupActionError, setGroupActionError] = useState<string | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);

  // Shared composer state
  const [draft, setDraft] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activePeerIdRef = useRef<string | null>(null);
  const activeGroupIdRef = useRef<string | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    activePeerIdRef.current = activePeer?.id ?? null;
  }, [activePeer]);

  useEffect(() => {
    activeGroupIdRef.current = activeGroup?.id ?? null;
  }, [activeGroup]);

  const directUnreadTotal = conversations.reduce((sum, c) => sum + c.unreadCount, 0);
  const groupUnreadTotal = groups.reduce((sum, g) => sum + g.unreadCount, 0);

  // Sync combined unread total to parent nav badge
  useEffect(() => {
    onUnreadTotalChange(directUnreadTotal + groupUnreadTotal);
  }, [directUnreadTotal, groupUnreadTotal, onUnreadTotalChange]);

  const refreshGroupsList = async () => {
    try {
      const list = await api.getGroups();
      setGroups(list);
      setActiveGroup((cur) => {
        if (!cur) return null;
        return list.find((g) => g.id === cur.id) ?? null;
      });
    } catch {
      // Ignore transient error
    }
  };

  // Load conversations and groups
  useEffect(() => {
    let active = true;
    setLoadingConvs(true);
    setLoadingGroups(true);

    api
      .getConversations()
      .then((list) => {
        if (active) setConversations(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingConvs(false);
      });

    api
      .getGroups()
      .then((list) => {
        if (active) setGroups(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingGroups(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Polling fallback when WebSocket is not connected (e.g. Vercel serverless)
  useEffect(() => {
    if (wsConnected) return;
    let cancelled = false;

    const sync = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const [convs, grps] = await Promise.all([api.getConversations(), api.getGroups()]);
        if (cancelled) return;
        const peerId = activePeerIdRef.current;
        const groupId = activeGroupIdRef.current;

        setConversations(
          convs.map((c) => (peerId && c.peer.id === peerId ? { ...c, unreadCount: 0 } : c))
        );
        setGroups(grps.map((g) => (groupId && g.id === groupId ? { ...g, unreadCount: 0 } : g)));

        if (peerId) {
          const res = await api.getMessages(peerId);
          if (!cancelled && activePeerIdRef.current === peerId) {
            setActivePeer(res.peer);
            setMessages((prev) => {
              if (
                prev.length === res.messages.length &&
                prev.every(
                  (m, idx) =>
                    m.id === res.messages[idx].id && m.readAt === res.messages[idx].readAt
                )
              ) {
                return prev;
              }
              return res.messages;
            });
          }
        } else if (groupId) {
          const res = await api.getGroupMessages(groupId);
          if (!cancelled && activeGroupIdRef.current === groupId) {
            setActiveGroup(res.group);
            setGroupMembers(res.members);
            setGroupMessages((prev) => {
              if (
                prev.length === res.messages.length &&
                prev.every((m, idx) => m.id === res.messages[idx].id)
              ) {
                return prev;
              }
              return res.messages;
            });
          }
        }
      } catch {
        // Ignore transient polling failure
      }
    };

    const timer = setInterval(() => {
      void sync();
    }, 3500);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [wsConnected]);

  const openChatWithPeer = async (peerId: string) => {
    setActiveGroup(null);
    setSidebarMode('direct');
    setLoadingMessages(true);
    setPeerTyping(false);
    setError(null);
    setDraft('');
    setImageDataUrl(null);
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

  const openGroupChat = async (groupId: string) => {
    setActivePeer(null);
    setSidebarMode('groups');
    setLoadingGroupMessages(true);
    setGroupTypingUsers({});
    setError(null);
    setDraft('');
    setImageDataUrl(null);
    setShowGroupMembersModal(false);
    setConfirmDeleteGroup(false);
    try {
      const res = await api.getGroupMessages(groupId);
      setActiveGroup(res.group);
      setGroupMembers(res.members);
      setGroupMessages(res.messages);
      setGroups((prev) =>
        prev.map((g) => (g.id === groupId ? { ...res.group, unreadCount: 0 } : g))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر فتح القروب.');
    } finally {
      setLoadingGroupMessages(false);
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
  }, [messages.length, groupMessages.length, peerTyping, Object.keys(groupTypingUsers).length]);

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

  // Load member candidates when Create Group modal is open
  useEffect(() => {
    if (!showCreateGroup) return;
    const timer = setTimeout(() => {
      api
        .listChatMembers(memberSearch)
        .then(setAvailableMembers)
        .catch(() => setAvailableMembers([]));
    }, 150);
    return () => clearTimeout(timer);
  }, [showCreateGroup, memberSearch]);

  // Load invite candidates when Group Members modal is open
  useEffect(() => {
    if (!showGroupMembersModal || !activeGroup) return;
    const timer = setTimeout(() => {
      api
        .listChatMembers(inviteSearch)
        .then((list) => {
          const existingIds = new Set(groupMembers.map((m) => m.id));
          setInviteCandidates(list.filter((u) => !existingIds.has(u.id)));
        })
        .catch(() => setInviteCandidates([]));
    }, 150);
    return () => clearTimeout(timer);
  }, [showGroupMembersModal, inviteSearch, activeGroup, groupMembers]);

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = lookupInput.trim();
    if (!trimmed) return;
    setLookupLoading(true);
    try {
      const accounts = await api.lookupChatAccounts(trimmed);
      setLookupResults(accounts);
      setLookupSearched(true);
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
        setGroupMembers((prev) =>
          prev.map((m) => (m.id === event.userId ? { ...m, isOnline: event.online } : m))
        );
      } else if (event.type === 'group:message') {
        const { groupId, message } = event;
        const isCurrentGroup = activeGroupIdRef.current === groupId;

        if (isCurrentGroup) {
          setGroupMessages((prev) =>
            prev.some((m) => m.id === message.id) ? prev : [...prev, message]
          );
          if (message.senderId !== currentUser.id) {
            setGroupTypingUsers((prev) => {
              const next = { ...prev };
              delete next[message.senderId];
              return next;
            });
            void api.markGroupRead(groupId).catch(() => {});
          }
        }

        setGroups((prev) => {
          const idx = prev.findIndex((g) => g.id === groupId);
          if (idx < 0) {
            void refreshGroupsList();
            return prev;
          }
          const unreadDelta = !isCurrentGroup && message.senderId !== currentUser.id ? 1 : 0;
          const updated: ChatGroup = {
            ...prev[idx],
            lastMessage: message,
            unreadCount: isCurrentGroup ? 0 : prev[idx].unreadCount + unreadDelta,
          };
          const others = prev.filter((g) => g.id !== groupId);
          return [updated, ...others];
        });
      } else if (event.type === 'group:typing') {
        if (activeGroupIdRef.current === event.groupId && event.fromUserId !== currentUser.id) {
          setGroupTypingUsers((prev) => {
            const next = { ...prev };
            if (event.isTyping) {
              next[event.fromUserId] = event.fromUsername;
            } else {
              delete next[event.fromUserId];
            }
            return next;
          });
        }
      } else if (event.type === 'group:msg_deleted') {
        if (activeGroupIdRef.current === event.groupId) {
          setGroupMessages((prev) => prev.filter((m) => m.id !== event.messageId));
        }
        void refreshGroupsList();
      } else if (event.type === 'group:updated') {
        void refreshGroupsList();
        if (activeGroupIdRef.current === event.groupId) {
          void api
            .getGroupMessages(event.groupId)
            .then((res) => {
              setActiveGroup(res.group);
              setGroupMembers(res.members);
            })
            .catch(() => {});
        }
      } else if (event.type === 'group:removed') {
        setGroups((prev) => prev.filter((g) => g.id !== event.groupId));
        if (activeGroupIdRef.current === event.groupId) {
          setActiveGroup(null);
          setGroupMembers([]);
          setGroupMessages([]);
          setShowGroupMembersModal(false);
        }
      }
    });
  }, [currentUser.id, subscribeWs]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (activePeer) {
      onSendTyping(activePeer.id, Boolean(val.trim()));
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        if (activePeerIdRef.current) {
          onSendTyping(activePeerIdRef.current, false);
        }
      }, 1800);
    } else if (activeGroup) {
      onSendGroupTyping(activeGroup.id, Boolean(val.trim()));
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      typingTimerRef.current = setTimeout(() => {
        if (activeGroupIdRef.current) {
          onSendGroupTyping(activeGroupIdRef.current, false);
        }
      }, 1800);
    }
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
    if (sending) return;
    const body = draft.trim();
    if (!body && !imageDataUrl) return;

    if (activePeer) {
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
    } else if (activeGroup) {
      setSending(true);
      setError(null);
      try {
        const sent = await api.sendGroupMessage(activeGroup.id, {
          body,
          mediaDataUrl: imageDataUrl || undefined,
        });
        setDraft('');
        setImageDataUrl(null);
        onSendGroupTyping(activeGroup.id, false);
        setGroupMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
        setGroups((prev) => {
          const others = prev.filter((g) => g.id !== activeGroup.id);
          return [{ ...activeGroup, lastMessage: sent, unreadCount: 0 }, ...others];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'تعذر إرسال الرسالة.');
      } finally {
        setSending(false);
      }
    }
  };

  const handleDeleteDirectMessage = async (messageId: string) => {
    await api.deleteMessage(messageId);
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  const handleDeleteGroupMessage = async (messageId: string) => {
    await api.deleteGroupMessage(messageId);
    setGroupMessages((prev) => prev.filter((m) => m.id !== messageId));
  };

  const toggleSelectedMember = (userId: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateGroupError(null);
    const trimmed = newGroupName.trim();
    if (trimmed.length < 2) {
      setCreateGroupError('اكتب اسماً للقروب من حرفين على الأقل.');
      return;
    }
    setCreatingGroup(true);
    try {
      const created = await api.createGroup({
        name: trimmed,
        description: newGroupDesc.trim(),
        memberIds: selectedMemberIds,
      });
      setGroups((prev) => [created, ...prev]);
      setShowCreateGroup(false);
      setNewGroupName('');
      setNewGroupDesc('');
      setMemberSearch('');
      setSelectedMemberIds([]);
      await openGroupChat(created.id);
    } catch (err) {
      setCreateGroupError(err instanceof Error ? err.message : 'تعذر إنشاء القروب.');
    } finally {
      setCreatingGroup(false);
    }
  };

  const handleInviteMember = async (userId: string) => {
    if (!activeGroup || groupActionBusy) return;
    setGroupActionBusy(true);
    setGroupActionError(null);
    try {
      const member = await api.addGroupMember(activeGroup.id, userId);
      setGroupMembers((prev) => [...prev, member]);
      setActiveGroup((cur) => (cur ? { ...cur, memberCount: cur.memberCount + 1 } : cur));
      setGroups((prev) =>
        prev.map((g) => (g.id === activeGroup.id ? { ...g, memberCount: g.memberCount + 1 } : g))
      );
    } catch (err) {
      setGroupActionError(err instanceof Error ? err.message : 'تعذر إضافة العضو.');
    } finally {
      setGroupActionBusy(false);
    }
  };

  const handleRemoveOrLeaveMember = async (userId: string) => {
    if (!activeGroup || groupActionBusy) return;
    setGroupActionBusy(true);
    setGroupActionError(null);
    try {
      await api.removeGroupMember(activeGroup.id, userId);
      if (userId === currentUser.id) {
        setGroups((prev) => prev.filter((g) => g.id !== activeGroup.id));
        setActiveGroup(null);
        setGroupMembers([]);
        setGroupMessages([]);
        setShowGroupMembersModal(false);
      } else {
        setGroupMembers((prev) => prev.filter((m) => m.id !== userId));
        setActiveGroup((cur) =>
          cur ? { ...cur, memberCount: Math.max(1, cur.memberCount - 1) } : cur
        );
        setGroups((prev) =>
          prev.map((g) =>
            g.id === activeGroup.id
              ? { ...g, memberCount: Math.max(1, g.memberCount - 1) }
              : g
          )
        );
      }
    } catch (err) {
      setGroupActionError(err instanceof Error ? err.message : 'تعذر تنفيذ الإجراء.');
    } finally {
      setGroupActionBusy(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!activeGroup || groupActionBusy) return;
    setGroupActionBusy(true);
    setGroupActionError(null);
    try {
      await api.deleteGroup(activeGroup.id);
      setGroups((prev) => prev.filter((g) => g.id !== activeGroup.id));
      setActiveGroup(null);
      setGroupMembers([]);
      setGroupMessages([]);
      setShowGroupMembersModal(false);
      setConfirmDeleteGroup(false);
    } catch (err) {
      setGroupActionError(err instanceof Error ? err.message : 'تعذر حذف القروب.');
    } finally {
      setGroupActionBusy(false);
    }
  };

  const hasActiveThread = Boolean(activePeer || activeGroup);
  const canManageActiveGroup =
    Boolean(activeGroup) && (activeGroup?.myRole === 'owner' || currentUser.role === 'admin');
  const activeGroupTypingList = Object.values(groupTypingUsers);
  const activeGroupOnlineCount = groupMembers.filter((m) => m.isOnline).length;

  return (
    <div className="bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-zinc-800 rounded-3xl overflow-hidden grid grid-cols-1 md:grid-cols-[350px_1fr] h-[calc(100vh-175px)] md:h-[calc(100vh-135px)] min-h-[540px]">
      {/* Sidebar: Direct Chats + Group Chats */}
      <aside
        className={`border-l border-zinc-200/80 dark:border-zinc-800 flex flex-col h-full overflow-hidden ${
          hasActiveThread ? 'hidden md:flex' : 'flex'
        }`}
      >
        <div className="p-4 border-b border-zinc-200/80 dark:border-zinc-800 space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
              الدردشة والسوالف
            </h1>
            <button
              type="button"
              onClick={() => {
                setCreateGroupError(null);
                setShowCreateGroup(true);
              }}
              className="min-h-[38px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء قروب</span>
            </button>
          </div>

          {/* Mode Tabs: Friends vs Groups */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-xl">
            <button
              type="button"
              onClick={() => setSidebarMode('direct')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                sidebarMode === 'direct'
                  ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <span>الأصدقاء</span>
              {directUnreadTotal > 0 && (
                <span className="text-rose-600 font-bold tabular-nums">({directUnreadTotal})</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSidebarMode('groups')}
              className={`min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                sidebarMode === 'groups'
                  ? 'bg-white dark:bg-[#1E1E24] text-zinc-900 dark:text-white shadow-sm'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>القروبات</span>
              {groupUnreadTotal > 0 && (
                <span className="text-rose-600 font-bold tabular-nums">({groupUnreadTotal})</span>
              )}
            </button>
          </div>

          {sidebarMode === 'direct' && (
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
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800/80">
          {sidebarMode === 'direct' ? (
            <>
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
                                {acc.isOnline
                                  ? 'متصل الآن'
                                  : acc.role === 'admin'
                                  ? 'مدير المنصة'
                                  : 'اضغط للمراسلة'}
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

              {/* Direct Conversations List */}
              {loadingConvs ? (
                <div className="p-8 text-center text-sm text-zinc-500">جاري تحميل المحادثات...</div>
              ) : conversations.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <MessageSquarePlus className="w-8 h-8 text-zinc-400 mx-auto" />
                  <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    لا توجد محادثات خاصة بعد
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                    اكتب اسم حساب صديقك في خانة البحث بالأعلى ليظهر لك وتبدأ الدردشة معه.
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
            </>
          ) : loadingGroups ? (
            <div className="p-8 text-center text-sm text-zinc-500">جاري تحميل القروبات...</div>
          ) : groups.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 flex items-center justify-center mx-auto">
                <Users className="w-6 h-6" />
              </div>
              <p className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                لا توجد قروبات سوالف بعد
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                أنشئ قروباً جديداً واجمع أصدقاءك للسوالف الجماعية ومشاركة الصور في مكان واحد.
              </p>
              <button
                type="button"
                onClick={() => {
                  setCreateGroupError(null);
                  setShowCreateGroup(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>إنشاء قروب جديد</span>
              </button>
            </div>
          ) : (
            groups.map((group) => {
              const isSelected = activeGroup?.id === group.id;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => openGroupChat(group.id)}
                  className={`w-full p-4 flex items-center gap-3 text-right transition-colors ${
                    isSelected
                      ? 'bg-rose-50/70 dark:bg-rose-950/25'
                      : 'hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
                  }`}
                >
                  <div className="w-11 h-11 rounded-2xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center shrink-0">
                    <Users className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-white truncate">
                        {group.name}
                      </span>
                      <span className="text-[11px] text-zinc-400 shrink-0">
                        {group.lastMessage
                          ? formatRelativeArabicTime(group.lastMessage.createdAt)
                          : `${group.memberCount} عضو`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {group.lastMessage
                          ? `${group.lastMessage.senderName}: ${
                              group.lastMessage.body || 'صورة مرفقة'
                            }`
                          : `${group.memberCount} أعضاء · ابدأ السوالف الآن`}
                      </p>
                      {group.unreadCount > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center tabular-nums shrink-0">
                          {group.unreadCount}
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

      {/* Active Thread Pane (Direct Chat OR Group Chat) */}
      <section
        className={`flex flex-col h-full overflow-hidden ${
          !hasActiveThread ? 'hidden md:flex' : 'flex'
        }`}
      >
        {!hasActiveThread ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center text-rose-600">
              <Users className="w-7 h-7" />
            </div>
            <div className="space-y-1.5 max-w-sm">
              <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                دردش مع أصدقائك أو أنشئ قروب سوالف
              </h2>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 leading-relaxed">
                ابحث عن اسم حساب صديقك للمحادثة الخاصة، أو أنشئ قروباً جماعياً يجمعكم للسوالف المباشرة.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setCreateGroupError(null);
                setShowCreateGroup(true);
              }}
              className="min-h-[44px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>إنشاء قروب سوالف جماعية</span>
            </button>
          </div>
        ) : activePeer ? (
          <>
            {/* Direct Thread Header */}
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

            {/* Direct Messages Stream */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 bg-[#FAFAFA]/60 dark:bg-[#0A0A0B]/40">
              {loadingMessages ? (
                <div className="text-center py-10 text-sm text-zinc-500">جاري تحميل الرسائل...</div>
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
                          onClick={() => handleDeleteDirectMessage(msg.id)}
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
          </>
        ) : activeGroup ? (
          <>
            {/* Group Thread Header */}
            <div className="px-4 sm:px-6 py-3.5 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveGroup(null)}
                  aria-label="العودة للقروبات"
                  className="md:hidden w-10 h-10 rounded-full flex items-center justify-center hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <ArrowRight className="w-5 h-5" />
                </button>
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 text-rose-600 flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                    {activeGroup.name}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                    {activeGroup.memberCount} أعضاء · متصل الآن: {activeGroupOnlineCount}
                    {activeGroup.description ? ` · ${activeGroup.description}` : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setGroupActionError(null);
                  setConfirmDeleteGroup(false);
                  setShowGroupMembersModal(true);
                }}
                className="min-h-[40px] px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Users className="w-4 h-4 text-rose-600" />
                <span>الأعضاء</span>
              </button>
            </div>

            {/* Group Messages Stream */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3.5 bg-[#FAFAFA]/60 dark:bg-[#0A0A0B]/40">
              {loadingGroupMessages ? (
                <div className="text-center py-10 text-sm text-zinc-500">جاري تحميل السوالف...</div>
              ) : groupMessages.length === 0 ? (
                <div className="text-center py-12 text-sm text-zinc-500 dark:text-zinc-400">
                  القروب جاهز! ابدأ السوالف بإرسال أول رسالة في «{activeGroup.name}».
                </div>
              ) : (
                groupMessages.map((msg) => {
                  const isMine = msg.senderId === currentUser.id;
                  const canDelete = isMine || canManageActiveGroup;
                  return (
                    <div
                      key={msg.id}
                      className={`flex items-end gap-2 group ${
                        isMine ? 'justify-start' : 'justify-end'
                      }`}
                    >
                      {!isMine && (
                        <button
                          type="button"
                          onClick={() => onOpenProfile(msg.senderId)}
                          className="shrink-0 mb-1"
                        >
                          <Avatar
                            name={msg.senderName}
                            src={msg.senderAvatar}
                            role={msg.senderRole}
                            size="sm"
                          />
                        </button>
                      )}

                      <div
                        className={`max-w-[76%] sm:max-w-[66%] rounded-2xl px-4 py-2.5 space-y-1.5 ${
                          isMine
                            ? 'bg-rose-600 text-white rounded-br-sm'
                            : 'bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100 rounded-bl-sm'
                        }`}
                      >
                        {!isMine && (
                          <button
                            type="button"
                            onClick={() => onOpenProfile(msg.senderId)}
                            className="text-xs font-bold text-rose-600 dark:text-rose-400 hover:underline block"
                          >
                            {msg.senderName}
                          </button>
                        )}
                        {msg.mediaUrl && (
                          <img
                            src={msg.mediaUrl}
                            alt="مرفق القروب"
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
                        </div>
                      </div>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleDeleteGroupMessage(msg.id)}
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

              {activeGroupTypingList.length > 0 && (
                <div className="flex justify-end">
                  <div className="px-4 py-2 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 text-xs text-zinc-500">
                    {activeGroupTypingList.join('، ')} يكتب الآن...
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          </>
        ) : null}

        {/* Shared Composer */}
        {hasActiveThread && (
          <div className="p-3 sm:p-4 border-t border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#141417] shrink-0 space-y-2.5">
            {error && <p className="text-xs text-rose-600 dark:text-rose-400 px-1">{error}</p>}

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
                placeholder={
                  activePeer
                    ? `اكتب رسالة إلى ${activePeer.username}...`
                    : `سولف في ${activeGroup?.name ?? 'القروب'}...`
                }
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
        )}
      </section>

      {/* Create Group Modal */}
      {showCreateGroup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="إنشاء قروب سوالف جماعية"
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#141417] border border-zinc-200 dark:border-zinc-800 rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Users className="w-5 h-5 text-rose-600" />
                <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white">
                  إنشاء قروب سوالف جماعية
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                aria-label="إغلاق"
                className="w-10 h-10 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="p-6 space-y-4">
              {createGroupError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {createGroupError}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  اسم القروب
                </label>
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  maxLength={50}
                  placeholder="مثال: ديوانية السوالف، قروب الأصدقاء..."
                  className="w-full h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  وصف القروب (اختياري)
                </label>
                <input
                  type="text"
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  maxLength={180}
                  placeholder="نبذة سريعة عن موضوع القروب..."
                  className="w-full h-11 px-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                    إضافة أصدقاء للقروب
                  </label>
                  <span className="text-xs text-zinc-500 tabular-nums">
                    تم اختيار {selectedMemberIds.length} عضو
                  </span>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="ابحث عن أسماء الأصدقاء..."
                    className="w-full h-10 pr-10 pl-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto border border-zinc-200/80 dark:border-zinc-800 rounded-2xl divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {availableMembers.length === 0 ? (
                    <p className="p-4 text-center text-xs text-zinc-500">
                      لا يوجد أعضاء آخرون مطابقون حالياً.
                    </p>
                  ) : (
                    availableMembers.map((acc) => {
                      const picked = selectedMemberIds.includes(acc.id);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => toggleSelectedMember(acc.id)}
                          className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-right transition-colors ${
                            picked
                              ? 'bg-rose-50/70 dark:bg-rose-950/30'
                              : 'hover:bg-zinc-50 dark:hover:bg-zinc-900'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              name={acc.username}
                              src={acc.avatarUrl}
                              role={acc.role}
                              size="sm"
                            />
                            <span className="text-sm font-medium text-zinc-900 dark:text-white truncate">
                              {acc.username}
                            </span>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                              picked
                                ? 'bg-rose-600 border-rose-600 text-white'
                                : 'border-zinc-300 dark:border-zinc-700'
                            }`}
                          >
                            {picked && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateGroup(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-sm font-medium"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={creatingGroup}
                  className="min-h-[44px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>{creatingGroup ? 'جاري الإنشاء...' : 'إنشاء وبدء السوالف'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Group Members & Management Modal */}
      {showGroupMembersModal && activeGroup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="أعضاء وإعدادات القروب"
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#141417] border border-zinc-200 dark:border-zinc-800 rounded-3xl w-full max-w-lg overflow-hidden shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between shrink-0">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold text-zinc-900 dark:text-white truncate">
                  {activeGroup.name}
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {groupMembers.length} أعضاء في القروب
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGroupMembersModal(false)}
                aria-label="إغلاق"
                className="w-10 h-10 rounded-full hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 overflow-y-auto flex-1">
              {groupActionError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {groupActionError}
                </div>
              )}

              {/* Invite New Member (Owner or Platform Admin) */}
              {canManageActiveGroup && (
                <div className="space-y-2.5">
                  <label className="block text-sm font-semibold text-zinc-900 dark:text-white">
                    إضافة عضو جديد للقروب
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-zinc-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={inviteSearch}
                      onChange={(e) => setInviteSearch(e.target.value)}
                      placeholder="ابحث باسم الحساب لإضافته..."
                      className="w-full h-10 pr-10 pl-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/40"
                    />
                  </div>
                  {inviteCandidates.length > 0 && (
                    <div className="max-h-36 overflow-y-auto border border-zinc-200/80 dark:border-zinc-800 rounded-2xl divide-y divide-zinc-100 dark:divide-zinc-800/80">
                      {inviteCandidates.map((cand) => (
                        <div
                          key={cand.id}
                          className="px-3.5 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              name={cand.username}
                              src={cand.avatarUrl}
                              role={cand.role}
                              size="sm"
                            />
                            <span className="text-sm font-medium text-zinc-900 dark:text-white truncate">
                              {cand.username}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={groupActionBusy}
                            onClick={() => handleInviteMember(cand.id)}
                            className="min-h-[34px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>إضافة</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Current Members List */}
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">
                  أعضاء القروب
                </h3>
                <div className="border border-zinc-200/80 dark:border-zinc-800 rounded-2xl divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {groupMembers.map((member) => {
                    const isSelf = member.id === currentUser.id;
                    const canKick = canManageActiveGroup && !isSelf;
                    return (
                      <div
                        key={member.id}
                        className="px-4 py-3 flex items-center justify-between gap-3"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setShowGroupMembersModal(false);
                            onOpenProfile(member.id);
                          }}
                          className="flex items-center gap-3 min-w-0 text-right group"
                        >
                          <Avatar
                            name={member.username}
                            src={member.avatarUrl}
                            role={member.userRole}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-zinc-900 dark:text-white group-hover:underline truncate">
                              {member.username}
                            </p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">
                              {member.groupRole === 'owner' ? 'منشئ القروب' : 'عضو'} ·{' '}
                              {member.isOnline ? 'متصل الآن' : 'غير متصل'}
                            </p>
                          </div>
                        </button>

                        {canKick && (
                          <button
                            type="button"
                            disabled={groupActionBusy}
                            onClick={() => handleRemoveOrLeaveMember(member.id)}
                            className="min-h-[36px] px-3 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                          >
                            إزالة
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-zinc-200/80 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                disabled={groupActionBusy}
                onClick={() => handleRemoveOrLeaveMember(currentUser.id)}
                className="min-h-[40px] px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-xs font-semibold text-zinc-700 dark:text-zinc-300 inline-flex items-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>مغادرة القروب</span>
              </button>

              {canManageActiveGroup &&
                (confirmDeleteGroup ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={groupActionBusy}
                      onClick={handleDeleteGroup}
                      className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                    >
                      تأكيد حذف القروب
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteGroup(false)}
                      className="min-h-[40px] px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs font-medium"
                    >
                      تراجع
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteGroup(true)}
                    className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>حذف القروب</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
