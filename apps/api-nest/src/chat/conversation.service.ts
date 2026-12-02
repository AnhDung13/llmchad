import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../common/app-exception.js';
import { MessageKey } from '../common/message-key.js';
import type { Paging } from '../common/paging.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface Conversation {
  id: string;
  title: string;
  createdAt: Date;
  modifiedAt: Date;
}

const CONVERSATION_SELECT = {
  id: true,
  title: true,
  createdAt: true,
  modifiedAt: true,
} as const;

/** Gộp ConversationService + ConversationRepository của Spring. Mọi truy vấn của user đều lọc theo user_id */
@Injectable()
export class ConversationService {
  constructor(private readonly prisma: PrismaService) {}

  /** Mới nhất trước (modified_at giảm dần) */
  getConversations(userId: string, paging: Paging): Promise<Conversation[]> {
    return this.prisma.conversation.findMany({
      where: { userId },
      orderBy: { modifiedAt: 'desc' },
      take: paging.size,
      skip: paging.size * (paging.page - 1),
      select: CONVERSATION_SELECT,
    });
  }

  /** 404 nếu không có, hoặc không thuộc user này */
  async getConversation(userId: string, id: string): Promise<Conversation> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id, userId },
      select: CONVERSATION_SELECT,
    });
    if (!conversation) throw notFound();
    return conversation;
  }

  createConversation(userId: string, title: string): Promise<Conversation> {
    return this.prisma.conversation.create({
      data: { userId, title },
      select: CONVERSATION_SELECT,
    });
  }

  /** Giống câu UPDATE ... SET title, modified_at = now() ... RETURNING của Spring */
  async updateConversation(
    userId: string,
    id: string,
    title: string,
  ): Promise<Conversation> {
    const [updated] = await this.prisma.conversation.updateManyAndReturn({
      where: { id, userId },
      data: { title, modifiedAt: new Date() },
      select: CONVERSATION_SELECT,
    });
    if (!updated) throw notFound();
    return updated;
  }

  /** Tin nhắn bị xoá theo (ON DELETE CASCADE) */
  async deleteConversation(userId: string, id: string): Promise<void> {
    const { count } = await this.prisma.conversation.deleteMany({
      where: { id, userId },
    });
    if (count === 0) throw notFound();
  }

  /** Đổi tên do hệ thống (tự đặt tên): không kiểm tra user, không đổi modified_at */
  async setTitle(id: string, title: string): Promise<void> {
    await this.prisma.conversation.updateMany({
      where: { id },
      data: { title },
    });
  }

  /** Có tin nhắn mới → conversation nhảy lên đầu danh sách */
  async touch(id: string): Promise<void> {
    await this.prisma.conversation.updateMany({
      where: { id },
      data: { modifiedAt: new Date() },
    });
  }
}

function notFound() {
  return new AppException(
    HttpStatus.NOT_FOUND,
    MessageKey.CONVERSATION_NOT_FOUND,
  );
}
