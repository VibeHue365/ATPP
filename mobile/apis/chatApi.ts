import httpClient from '@/apis/httpClient';
import type { ChatMessage, ChatRoom } from '@/types/chat';
export const chatApi = {
  rooms: () => httpClient.get<never, ChatRoom[]>('/chat/rooms'),
  partners: () => httpClient.get<never, Array<Record<string, any>>>('/chat/partners'),
  messages: (roomId: string, limit = 100, skip = 0) =>
    httpClient.get<never, ChatMessage[]>(`/chat/rooms/${roomId}/messages?limit=${limit}&skip=${skip}`),
  createRoom: (otherUserId: string) =>
    httpClient.post<never, ChatRoom>('/chat/rooms', { otherUserId }),
  supportRoom: () => httpClient.post<never, ChatRoom>('/chat/support-room', {}),
  send: (roomId: string, messageText: string, attachments: string[] = []) =>
    httpClient.post<never, ChatMessage>(`/chat/rooms/${roomId}/messages`, { messageText, attachments }),
  upload: (body: FormData) =>
    httpClient.post<never, { url: string }>('/chat/upload', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
};
