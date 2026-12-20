import { Module } from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { ChatController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

@Module({
  imports: [PrismaModule],
  controllers: [ChatController],
  providers: [ChatService, ChatGateway, PaginationService],
  exports: [ChatService],
})
export class ChatModule {}
