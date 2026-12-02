import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { ConversationService } from './conversation.service.js';

/** Một trang web model đã đọc, gửi cho frontend (event `sources`) và lưu vào messages.sources */
export interface Source {
  title: string;
  url: string;
}

export interface Message {
  id: string;
  role: string;
  content: string;
  reasoning: string | null;
  sources: Source[] | null;
  createdAt: Date;
}

const MESSAGE_SELECT = {
  id: true,
  role: true,
  content: true,
  reasoning: true,
  sources: true,
  createdAt: true,
} as const;

/** Gộp MessageService + MessageRepositoriy của Spring */
@Injectable()
export class MessageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ConversationService,
  ) {}

  /** Cũ nhất trước. 404 nếu conversation không thuộc user */
  async getMessages(
    userId: string,
    conversationId: string,
  ): Promise<Message[]> {
    await this.conversations.getConversation(userId, conversationId);
    return this.listMessages(conversationId);
  }

  async listMessages(conversationId: string): Promise<Message[]> {
    const rows = await this.prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'asc' },
      select: MESSAGE_SELECT,
    });
    return rows.map(toMessage);
  }

  /** `sources` null hoặc rỗng thì cột để NULL */
  async insertMessage(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    reasoning: string | null,
    sources: Source[] | null = null,
  ): Promise<Message> {
    const row = await this.prisma.message.create({
      data: {
        conversationId,
        role,
        content,
        reasoning,
        ...(sources && sources.length > 0
          ? { sources: sources.map(({ title, url }) => ({ title, url })) }
          : {}),
      },
      select: MESSAGE_SELECT,
    });
    return toMessage(row);
  }
}

function toMessage(row: {
  id: string;
  role: string;
  content: string;
  reasoning: string | null;
  sources: unknown;
  createdAt: Date;
}): Message {
  return { ...row, sources: (row.sources as Source[] | null) ?? null };
}
