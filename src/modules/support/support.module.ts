import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { SupportController } from './support.controller';
import { SupportService } from './support.service';
import { SmtpProvider } from '../../common/providers/smtp.provider';

@Module({
  imports: [PrismaModule],
  controllers: [SupportController],
  providers: [SupportService, SmtpProvider],
})
export class SupportModule {}
