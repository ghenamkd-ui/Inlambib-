import type {
  AdminStats,
  AdminUserSummary,
  ChatConversation,
  ChatGroup,
  ChatGroupMember,
  ChatPeer,
  Comment,
  CustomSection,
  DirectMessage,
  GroupMessage,
  Post,
  PublicProfile,
  StoryGroup,
  StoryItem,
  User,
} from './types';

// Keep Bearer token strictly in memory (never localStorage or sessionStorage)
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  let res: Response;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetch(path, { ...options, headers });
    } catch {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      throw new Error('تعذر الوصول إلى الخادم. تأكد من اتصالك ثم أعد المحاولة.');
    }

    if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
      await new Promise((r) => setTimeout(r, 600));
      continue;
    }
    break;
  }

  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }

  if (!res.ok) {
    if (typeof data?.error === 'string' && data.error) {
      throw new Error(data.error);
    }
    if (res.status === 404) {
      throw new Error('المسار المطلوب غير متاح على الخادم (404). يرجى التحقق من اتصال الواجهة بالخادم.');
    }
    if (res.status === 413) {
      throw new Error('حجم الملف المرفق كبير جداً على الخادم. يرجى اختيار ملف أصغر (أقل من 3 ميجابايت).');
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error('الخادم يعيد التشغيل حالياً، يرجى المحاولة مرة أخرى بعد ثوانٍ.');
    }
    throw new Error(`حدث خطأ أثناء الاتصال بالخادم (رمز ${res.status}).`);
  }
  return data as T;
}

export const api = {
  getAdminStatus: () =>
    apiRequest<{ needsSetup: boolean; envConfigured: boolean; ephemeralDbWarning?: boolean }>(
      '/api/auth/admin-status'
    ),

  setupAdmin: async (passcode: string) => {
    const data = await apiRequest<{ token: string; user: User }>('/api/auth/admin-setup', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    setAuthToken(data.token);
    return data.user;
  },

  loginAdmin: async (passcode: string) => {
    const data = await apiRequest<{ token: string; user: User }>('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    setAuthToken(data.token);
    return data.user;
  },

  loginUser: async (username: string, password: string) => {
    const data = await apiRequest<
      | { authenticated: true; token: string; user: User }
      | { authenticated: false; requiresPasswordSetup: true; username: string }
    >('/api/auth/user-login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (data.authenticated) {
      setAuthToken(data.token);
    }
    return data;
  },

  setupUserPassword: async (username: string, newPassword: string) => {
    const data = await apiRequest<{ authenticated: true; token: string; user: User }>(
      '/api/auth/user-setup-password',
      {
        method: 'POST',
        body: JSON.stringify({ username, newPassword }),
      }
    );
    setAuthToken(data.token);
    return data.user;
  },

  registerUser: async (payload: { username: string; password: string; bio?: string }) => {
    const data = await apiRequest<{ authenticated: true; token: string; user: User }>(
      '/api/auth/user-register',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    setAuthToken(data.token);
    return data.user;
  },

  logout: async () => {
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setAuthToken(null);
    }
  },

  updateMe: async (payload: {
    bio?: string;
    avatarDataUrl?: string;
    removeAvatar?: boolean;
    currentPassword?: string;
    newPassword?: string;
  }) => {
    const data = await apiRequest<{ user: User }>('/api/users/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return data.user;
  },

  getProfile: async (userId: string) => {
    const data = await apiRequest<{ profile: PublicProfile }>(`/api/users/${encodeURIComponent(userId)}/profile`);
    return data.profile;
  },

  // Admin
  getAdminUsers: () =>
    apiRequest<{ users: AdminUserSummary[]; stats: AdminStats }>('/api/admin/users'),

  addAdminUser: async (payload: { username: string; password?: string; bio?: string }) => {
    const data = await apiRequest<{ user: AdminUserSummary }>('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.user;
  },

  resetAdminUserPassword: (userId: string, password?: string) =>
    apiRequest<{ ok: boolean; hasPassword: boolean }>(
      `/api/admin/users/${encodeURIComponent(userId)}/reset-password`,
      {
        method: 'POST',
        body: JSON.stringify({ password: password || '' }),
      }
    ),

  deleteAdminUser: (userId: string) =>
    apiRequest<{ ok: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),

  // Sections (Custom tabs created by Admin)
  getSections: async () => {
    const data = await apiRequest<{ sections: CustomSection[] }>('/api/sections');
    return data.sections;
  },

  createSection: async (payload: { name: string; description?: string }) => {
    const data = await apiRequest<{ section: CustomSection }>('/api/admin/sections', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.section;
  },

  updateSection: (sectionId: string, payload: { name: string; description?: string }) =>
    apiRequest<{ ok: boolean; name: string; description: string }>(
      `/api/admin/sections/${encodeURIComponent(sectionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteSection: (sectionId: string) =>
    apiRequest<{ ok: boolean }>(`/api/admin/sections/${encodeURIComponent(sectionId)}`, {
      method: 'DELETE',
    }),

  // Posts
  getPosts: async (
    params: { filter?: string; q?: string; authorId?: string; sectionId?: string; saved?: boolean } = {}
  ) => {
    const search = new URLSearchParams();
    if (params.filter && params.filter !== 'all') search.set('filter', params.filter);
    if (params.q) search.set('q', params.q);
    if (params.authorId) search.set('authorId', params.authorId);
    if (params.sectionId) search.set('sectionId', params.sectionId);
    if (params.saved) search.set('saved', '1');
    const qs = search.toString();
    const data = await apiRequest<{ posts: Post[] }>(`/api/posts${qs ? `?${qs}` : ''}`);
    return data.posts;
  },

  createPost: async (payload: {
    caption: string;
    mediaDataUrl?: string;
    textTheme?: string;
    location?: string;
    sectionId?: string;
  }) => {
    const data = await apiRequest<{ post: Post }>('/api/posts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.post;
  },

  updatePost: (postId: string, payload: { caption: string; location?: string }) =>
    apiRequest<{ ok: boolean; caption: string; location: string | null; updatedAt: number }>(
      `/api/posts/${encodeURIComponent(postId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deletePost: (postId: string) =>
    apiRequest<{ ok: boolean }>(`/api/posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
    }),

  toggleLike: (postId: string) =>
    apiRequest<{ isLiked: boolean; likesCount: number }>(
      `/api/posts/${encodeURIComponent(postId)}/like`,
      { method: 'POST' }
    ),

  toggleSave: (postId: string) =>
    apiRequest<{ isSaved: boolean }>(`/api/posts/${encodeURIComponent(postId)}/save`, {
      method: 'POST',
    }),

  addComment: async (postId: string, body: string) => {
    const data = await apiRequest<{ comment: Comment }>(
      `/api/posts/${encodeURIComponent(postId)}/comments`,
      {
        method: 'POST',
        body: JSON.stringify({ body }),
      }
    );
    return data.comment;
  },

  deleteComment: (commentId: string) =>
    apiRequest<{ ok: boolean }>(`/api/comments/${encodeURIComponent(commentId)}`, {
      method: 'DELETE',
    }),

  // Stories
  getStories: async () => {
    const data = await apiRequest<{ groups: StoryGroup[] }>('/api/stories');
    return data.groups;
  },

  createStory: async (payload: { textContent?: string; mediaDataUrl?: string; theme?: string }) => {
    const data = await apiRequest<{ story: StoryItem }>('/api/stories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.story;
  },

  deleteStory: (storyId: string) =>
    apiRequest<{ ok: boolean }>(`/api/stories/${encodeURIComponent(storyId)}`, {
      method: 'DELETE',
    }),

  // Direct Chat
  lookupChatAccounts: async (q: string) => {
    const data = await apiRequest<{ accounts: ChatPeer[] }>(
      `/api/chats/lookup?q=${encodeURIComponent(q)}`
    );
    return data.accounts;
  },

  getConversations: async () => {
    const data = await apiRequest<{ conversations: ChatConversation[] }>('/api/chats/conversations');
    return data.conversations;
  },

  getMessages: (peerId: string) =>
    apiRequest<{ peer: ChatPeer; messages: DirectMessage[] }>(
      `/api/chats/${encodeURIComponent(peerId)}/messages`
    ),

  sendMessage: async (peerId: string, payload: { body?: string; mediaDataUrl?: string }) => {
    const data = await apiRequest<{ message: DirectMessage }>(
      `/api/chats/${encodeURIComponent(peerId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return data.message;
  },

  deleteMessage: (messageId: string) =>
    apiRequest<{ ok: boolean }>(`/api/chats/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
    }),

  // Group Chats (سوالف جماعية)
  listChatMembers: async (q = '') => {
    const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    const data = await apiRequest<{ accounts: ChatPeer[] }>(`/api/chats/members${qs}`);
    return data.accounts;
  },

  getGroups: async () => {
    const data = await apiRequest<{ groups: ChatGroup[] }>('/api/groups');
    return data.groups;
  },

  createGroup: async (payload: { name: string; description?: string; memberIds?: string[] }) => {
    const data = await apiRequest<{ group: ChatGroup }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.group;
  },

  getGroupMessages: (groupId: string) =>
    apiRequest<{ group: ChatGroup; members: ChatGroupMember[]; messages: GroupMessage[] }>(
      `/api/groups/${encodeURIComponent(groupId)}/messages`
    ),

  markGroupRead: (groupId: string) =>
    apiRequest<{ ok: boolean }>(`/api/groups/${encodeURIComponent(groupId)}/read`, {
      method: 'POST',
    }),

  sendGroupMessage: async (groupId: string, payload: { body?: string; mediaDataUrl?: string }) => {
    const data = await apiRequest<{ message: GroupMessage }>(
      `/api/groups/${encodeURIComponent(groupId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return data.message;
  },

  addGroupMember: async (groupId: string, userId: string) => {
    const data = await apiRequest<{ member: ChatGroupMember }>(
      `/api/groups/${encodeURIComponent(groupId)}/members`,
      {
        method: 'POST',
        body: JSON.stringify({ userId }),
      }
    );
    return data.member;
  },

  removeGroupMember: (groupId: string, userId: string) =>
    apiRequest<{ ok: boolean; groupDeleted: boolean }>(
      `/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    ),

  deleteGroup: (groupId: string) =>
    apiRequest<{ ok: boolean }>(`/api/groups/${encodeURIComponent(groupId)}`, {
      method: 'DELETE',
    }),

  deleteGroupMessage: (messageId: string) =>
    apiRequest<{ ok: boolean }>(`/api/groups/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
    }),
};
