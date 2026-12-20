import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { FirebaseMessagingProvider } from './firebase-messaging.provider';

@Global()
@Module({
  imports: [PrismaModule],
  providers: [FirebaseMessagingProvider],
  exports: [FirebaseMessagingProvider],
})
export class FirebaseMessagingModule {}
