import {
  Controller,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import {
  DOCUMENT_MIME_TYPES,
  FileStorageService,
  type UploadedAsset,
} from '../../common/storage/file-storage.service';

@Controller('uploads')
export class UploadController {
  constructor(private readonly storage: FileStorageService) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    }),
  )
  upload(
    @UploadedFile() file: UploadedAsset | undefined,
    @Req() request: Request,
  ) {
    return this.storage.save(file, DOCUMENT_MIME_TYPES, request);
  }
}
