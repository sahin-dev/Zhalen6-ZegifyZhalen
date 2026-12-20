import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { ReadStream } from 'fs';
import nodemailer, { Transporter } from 'nodemailer';
import smpConfigToken, { smtpConfig } from '../../config/smtp.config';

export type MailOptions = {
  to: string;
  subject: string;
  html: string | ReadStream;
};
@Injectable()
export class SmtpProvider {
  private readonly transporter: Transporter;
  private readonly logger = new Logger(SmtpProvider.name);

  constructor(
    @Inject(smpConfigToken.KEY)
    private readonly smtpConfiguration: ConfigType<typeof smtpConfig>,
  ) {
    try {
      this.transporter = nodemailer.createTransport({
        host: this.smtpConfiguration.host,
        port: this.smtpConfiguration.port,
        auth: {
          user: this.smtpConfiguration.user,
          pass: this.smtpConfiguration.password,
        },
      });
      this.transporter.verify();
      this.logger.log('Smtp transporter verified');
    } catch (err) {
      this.logger.log('smtp transporter connection failled!');
    }
  }

  async sendMail(options: MailOptions): Promise<boolean> {
    try {
      await this.transporter.sendMail({ ...options, from: 'no-reply@zegifyx.com' });
      this.logger.log(`Email sent to ${options.to}`);
      return true;
    } catch (error) {
      this.logger.error(`Sending email to ${options.to} failed`, error);
      return false;
    }
  }
}
