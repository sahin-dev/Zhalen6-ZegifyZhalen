import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../../generated/prisma/client';

/**
 * Maps Prisma errors that reach the HTTP layer to client-facing statuses
 * instead of a generic 500, without leaking query details.
 */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientValidationError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(
    exception:
      | Prisma.PrismaClientKnownRequestError
      | Prisma.PrismaClientValidationError,
    host: ArgumentsHost,
  ) {
    if (host.getType() !== 'http') throw exception;
    const response = host.switchToHttp().getResponse<Response>();
    const [status, message] = this.map(exception);
    if (status >= 500) {
      this.logger.error(exception.message, exception.stack);
    }
    response.status(status).json({
      statusCode: status,
      message,
      error: HttpStatus[status],
    });
  }

  private map(
    exception:
      | Prisma.PrismaClientKnownRequestError
      | Prisma.PrismaClientValidationError,
  ): [number, string] {
    if (exception instanceof Prisma.PrismaClientValidationError) {
      return [HttpStatus.INTERNAL_SERVER_ERROR, 'Internal server error'];
    }
    switch (exception.code) {
      case 'P2002':
        return [
          HttpStatus.CONFLICT,
          'A record with these details already exists',
        ];
      case 'P2025':
      case 'P2001':
        return [HttpStatus.NOT_FOUND, 'Record not found'];
      case 'P2003':
      case 'P2014':
        return [
          HttpStatus.CONFLICT,
          'This record is still referenced by other records',
        ];
      case 'P2034':
        return [
          HttpStatus.CONFLICT,
          'The request conflicted with a concurrent update; please retry',
        ];
      default:
        return [HttpStatus.INTERNAL_SERVER_ERROR, 'Internal server error'];
    }
  }
}
