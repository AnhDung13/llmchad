import { Module } from '@nestjs/common';
import { ConversationController, SearchController } from './chat.controller.js';
import { ConversationService } from './conversation.service.js';
import { LlmClient } from './llm.client.js';
import { MessageService } from './message.service.js';
import {
  TavilyClient,
  TinyFishClient,
  WebSearchProviders,
} from './search/web-search.js';
import { StreamingService } from './streaming.service.js';
import { TitleService } from './title.service.js';

@Module({
  controllers: [ConversationController, SearchController],
  providers: [
    ConversationService,
    MessageService,
    StreamingService,
    TitleService,
    LlmClient,
    TavilyClient,
    TinyFishClient,
    WebSearchProviders,
  ],
})
export class ChatModule {}
