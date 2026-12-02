import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { CurrentUser } from '../auth/public.decorator.js';
import { success } from '../common/api-response.js';
import { MessageKey } from '../common/message-key.js';
import { type Paging, PagingPipe } from '../common/paging.js';
import { notBlank, UuidPipe, ZodPipe } from '../common/validation.js';
import { ConversationService } from './conversation.service.js';
import { MessageService } from './message.service.js';
import { WebSearchProviders } from './search/web-search.js';
import { StreamingService } from './streaming.service.js';

const ConversationSchema = z.object({
  title: notBlank().refine((s) => s.length <= 200, {
    error: MessageKey.TITLE_TOO_LONG,
  }),
});

/** `searchProvider`: "tavily", "tinyfish"; null hoặc provider chưa có key thì không search */
const MessageSchema = z.object({
  content: notBlank(),
  searchProvider: z.string({ error: MessageKey.MALFORMED_JSON }).nullish(),
});

@Controller('conversations')
export class ConversationController {
  constructor(
    private readonly conversations: ConversationService,
    private readonly messages: MessageService,
    private readonly streaming: StreamingService,
  ) {}

  @Get()
  async list(
    @CurrentUser() userId: string,
    @Query(new PagingPipe()) paging: Paging,
  ) {
    return success(
      HttpStatus.OK,
      null,
      await this.conversations.getConversations(userId, paging),
    );
  }

  @Get(':id')
  async get(@CurrentUser() userId: string, @Param('id', UuidPipe) id: string) {
    return success(
      HttpStatus.OK,
      null,
      await this.conversations.getConversation(userId, id),
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() userId: string,
    @Body(new ZodPipe(ConversationSchema))
    body: z.output<typeof ConversationSchema>,
  ) {
    return success(
      HttpStatus.CREATED,
      null,
      await this.conversations.createConversation(userId, body.title),
    );
  }

  @Put(':id')
  async update(
    @CurrentUser() userId: string,
    @Param('id', UuidPipe) id: string,
    @Body(new ZodPipe(ConversationSchema))
    body: z.output<typeof ConversationSchema>,
  ) {
    return success(
      HttpStatus.OK,
      null,
      await this.conversations.updateConversation(userId, id, body.title),
    );
  }

  /** 204 không body, như ResponseEntity.noContent() */
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @CurrentUser() userId: string,
    @Param('id', UuidPipe) id: string,
  ) {
    await this.conversations.deleteConversation(userId, id);
  }

  @Get(':id/messages')
  async getMessages(
    @CurrentUser() userId: string,
    @Param('id', UuidPipe) id: string,
  ) {
    return success(
      HttpStatus.OK,
      null,
      await this.messages.getMessages(userId, id),
    );
  }

  /** SSE (text/event-stream), không bọc envelope. Tự ghi vào `res` vì @Sse() của Nest chỉ nhận GET */
  @Post(':id/stream')
  async stream(
    @CurrentUser() userId: string,
    @Param('id', UuidPipe) id: string,
    @Body(new ZodPipe(MessageSchema)) body: z.output<typeof MessageSchema>,
    @Res() res: Response,
  ) {
    await this.streaming.stream(userId, id, body, res);
  }
}

@Controller('search')
export class SearchController {
  constructor(private readonly searchProviders: WebSearchProviders) {}

  /** Các provider đã có API key, để frontend chỉ hiện những lựa chọn dùng được */
  @Get('providers')
  providers() {
    return success(HttpStatus.OK, null, this.searchProviders.enabledIds());
  }
}
