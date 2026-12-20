import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import { randomUUID } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { basename, join } from 'path';

export interface UploadedAsset {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

export const UPLOADS_ROUTE = '/uploads/';
export const UPLOADS_DIRECTORY = join(process.cwd(), 'uploads');

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const DOCUMENT_MIME_TYPES = [...IMAGE_MIME_TYPES, 'application/pdf'];

const extensionByMimeType: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

/** File signatures, so a renamed executable cannot pass as an image. */
function matchesSignature(mimeType: string, buffer: Buffer): boolean {
  switch (mimeType) {
    case 'image/jpeg':
      return (
        buffer.length > 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    case 'image/png':
      return buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'application/pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    default:
      return false;
  }
}

@Injectable()
export class FileStorageService {
  private readonly logger = new Logger(FileStorageService.name);

  /**
   * Validates and stores an uploaded file under `uploads/`, returning its
   * public URL. APP_PUBLIC_URL is preferred over the request host so links
   * stay correct behind a proxy and cannot be poisoned via the Host header.
   */
  async save(
    file: UploadedAsset | undefined,
    allowedTypes: readonly string[],
    request?: Request,
  ): Promise<{ url: string; mime_type: string; size: number }> {
    if (!file) throw new BadRequestException('A file is required');
    if (!allowedTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        `Unsupported file type. Allowed: ${allowedTypes.join(', ')}`,
      );
    }
    if (!matchesSignature(file.mimetype, file.buffer)) {
      throw new BadRequestException('File content does not match its type');
    }

    const filename = `${Date.now()}-${randomUUID()}${extensionByMimeType[file.mimetype]}`;
    await mkdir(UPLOADS_DIRECTORY, { recursive: true });
    await writeFile(join(UPLOADS_DIRECTORY, filename), file.buffer);
    return {
      url: `${this.publicBaseUrl(request)}${UPLOADS_ROUTE}${filename}`,
      mime_type: file.mimetype,
      size: file.size,
    };
  }

  /** Deletes a file previously stored by this service; ignores other URLs. */
  async removeByUrl(url: string | null | undefined): Promise<void> {
    if (!url) return;
    let pathname: string;
    try {
      pathname = new URL(url).pathname;
    } catch {
      return;
    }
    if (!pathname.startsWith(UPLOADS_ROUTE)) return;
    const filename = basename(pathname);
    try {
      await unlink(join(UPLOADS_DIRECTORY, filename));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn(
          `Could not delete upload ${filename}: ${(error as Error).message}`,
        );
      }
    }
  }

  private publicBaseUrl(request?: Request): string {
    const configured = process.env.APP_PUBLIC_URL?.trim().replace(/\/+$/, '');
    if (configured) return configured;
    if (request) return `${request.protocol}://${request.get('host')}`;
    return `http://localhost:${process.env.PORT ?? 3000}`;
  }
}
