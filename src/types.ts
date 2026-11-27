export type UserRole = 'admin' | 'user';

export interface User {
  id: string;
  username: string;
  role: UserRole;
  avatarUrl: string | null;
  bio: string;
  createdAt: number;
}

export interface Comment {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  authorRole: UserRole;
  body: string;
  createdAt: number;
}

export type PostKind = 'image' | 'video' | 'text';

export interface Post {
  id: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  authorRole: UserRole;
  kind: PostKind;
  caption: string;
  mediaUrl: string | null;
  textTheme: string | null;
  location: string | null;
  sectionId: string | null;
  sectionName: string | null;
  createdAt: number;
  updatedAt: number | null;
  likesCount: number;
  commentsCount: number;
  isLiked: boolean;
  isSaved: boolean;
  comments: Comment[];
}

export interface StoryItem {
  id: string;
  kind: 'image' | 'text';
  textContent: string | null;
  mediaUrl: string | null;
  theme: string | null;
  createdAt: number;
  expiresAt: number;
}

export interface StoryGroup {
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  authorRole: UserRole;
  items: StoryItem[];
}

export interface AdminUserSummary {
  id: string;
  username: string;
  role: 'user';
  avatarUrl: string | null;
  bio: string;
  createdAt: number;
  hasPassword: boolean;
  postCount: number;
  commentCount: number;
}

export interface AdminStats {
  totalUsers: number;
  totalPosts: number;
  totalLikes: number;
  totalComments: number;
}

export interface PublicProfile {
  id: string;
  username: string;
  role: UserRole;
  avatarUrl: string | null;
  bio: string;
  createdAt: number;
  postCount: number;
  likesReceived: number;
}

export interface ChatPeer {
  id: string;
  username: string;
  role: UserRole;
  avatarUrl: string | null;
  bio: string;
  isOnline: boolean;
}

export interface DirectMessage {
  id: string;
  senderId: string;
  receiverId: string;
  body: string;
  mediaUrl: string | null;
  readAt: number | null;
  createdAt: number;
}

export interface ChatConversation {
  peer: ChatPeer;
  lastMessage: DirectMessage | null;
  unreadCount: number;
}

export interface CustomSection {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  postCount: number;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string | null;
  senderRole: UserRole;
  body: string;
  mediaUrl: string | null;
  createdAt: number;
}

export interface ChatGroupMember {
  id: string;
  username: string;
  userRole: UserRole;
  groupRole: 'owner' | 'member';
  avatarUrl: string | null;
  bio: string;
  joinedAt: number;
  isOnline: boolean;
}

export interface ChatGroup {
  id: string;
  name: string;
  description: string;
  creatorId: string;
  myRole: 'owner' | 'member';
  createdAt: number;
  memberCount: number;
  unreadCount: number;
  lastMessage: GroupMessage | null;
}

