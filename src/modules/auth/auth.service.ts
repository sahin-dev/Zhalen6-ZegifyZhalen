import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  ConflictException,
  Logger,
  Inject,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { SmtpProvider } from '../../common/providers/smtp.provider';
import * as bcrypt from 'bcrypt';
import { randomInt } from 'crypto';
import type { ConfigType } from '@nestjs/config';
import jwtConfig from '../../config/jwt.config';
import {
  SignUpDto,
  SignInDto,
  ForgetPasswordDto,
  VerifyOtpDto,
  ResetPasswordDto,
  AuthResponseDto,
  AuthResultDto,
  EmailUnverifiedResponseDto,
  UserResponseDto,
} from './dtos';
import type { User } from '../../../generated/prisma/client';
import type { JwtSignOptions } from '@nestjs/jwt';

interface TokenPayload {
  sub: string;
  email: string;
  role: string;
}

type OtpPurpose = 'PASSWORD_RESET' | 'EMAIL_VERIFICATION';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly OTP_EXPIRY_MINUTES = 10;
  private readonly OTP_MAX_ATTEMPTS = 5;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly smtpProvider: SmtpProvider,
    @Inject(jwtConfig.KEY)
    private readonly jwtConfiguration: ConfigType<typeof jwtConfig>,
  ) {}

  /**
   * Sign up a new user
   */
  async signUp(signUpDto: SignUpDto): Promise<AuthResultDto> {
    const {
      email,
      phone,
      password,
      confirm_password,
      accepted_terms,
      ...userData
    } = signUpDto;
    if (confirm_password && confirm_password !== password) {
      throw new BadRequestException('Passwords do not match');
    }

    // Check if user already exists. Phone is optional; only match on it when
    // given, because `{ phone: undefined }` would match every user.
    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [{ email }, ...(phone ? [{ phone }] : [])],
      },
    });

    if (existingUser) {
      // Say which field is taken: a phone number already on another account
      // must not read as "this email is registered".
      const field = existingUser.email === email ? 'email' : 'phone';
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        field,
        message:
          field === 'email'
            ? 'This email is already registered'
            : 'This phone number is already linked to another account',
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 12);

    try {
      // Create user
      const user = await this.prisma.user.create({
        data: {
          email,
          phone,
          hashed_password: hashedPassword,
          email_verified: false,
          terms_accepted_at: accepted_terms ? new Date() : null,
          ...userData,
        },
      });

      await this.createAndSendOtp(user, 'EMAIL_VERIFICATION');

      return this.emailUnverifiedResponse(
        user.email,
        'Account created. Please verify your email with the OTP sent to your email address.',
      );
    } catch (error) {
      this.logger.error('Error during sign up:', error);
      throw new BadRequestException('Failed to create user');
    }
  }

  /**
   * Sign in a user
   */
  async signIn(signInDto: SignInDto): Promise<AuthResultDto> {
    const { email, password } = signInDto;

    // Find user by email
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // Check if user is blocked
    if (user.is_blocked) {
      throw new UnauthorizedException('User account is blocked');
    }
    if (user.suspended_until && user.suspended_until > new Date()) {
      throw new UnauthorizedException('User account is suspended');
    }

    // Verify password
    const isPasswordValid = await bcrypt.compare(
      password,
      user.hashed_password,
    );

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.email_verified) {
      await this.createAndSendOtp(user, 'EMAIL_VERIFICATION');
      return this.emailUnverifiedResponse(
        user.email,
        'Email is not verified. A new OTP has been sent to your email address.',
      );
    }

    // Generate tokens
    const { access_token, refresh_token } = this.generateTokens(
      user.id,
      user.email,
      user.role,
    );

    return {
      access_token,
      refresh_token,
      user: this.mapUserToResponse(user),
    };
  }

  /**
   * Send OTP to user email for password reset
   */
  async forgetPassword(
    forgetPasswordDto: ForgetPasswordDto,
  ): Promise<{ message: string }> {
    const { email } = forgetPasswordDto;

    // Check if user exists
    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      // Don't reveal whether email exists or not for security
      return {
        message: 'If an account exists with this email, an OTP has been sent',
      };
    }

    await this.createAndSendOtp(user, 'PASSWORD_RESET');

    return {
      message: 'If an account exists with this email, an OTP has been sent',
    };
  }

  /**
   * Verify OTP
   */
  async verifyOtp(
    verifyOtpDto: VerifyOtpDto,
  ): Promise<{ message: string; verified: boolean }> {
    const { email, otp } = verifyOtpDto;

    const user = await this.prisma.user.findUnique({ where: { email } });
    const otpData = user
      ? await this.prisma.verificationCode.findFirst({
          where: {
            user_id: user.id,
            purpose: 'PASSWORD_RESET',
            verifiedAt: null,
          },
          orderBy: { createdAt: 'desc' },
        })
      : null;

    if (!otpData) {
      throw new BadRequestException('No OTP found for this email');
    }

    // Check if OTP has expired
    if (new Date() > otpData.expiresAt) {
      await this.prisma.verificationCode.delete({ where: { id: otpData.id } });
      throw new BadRequestException('OTP has expired');
    }

    if (otpData.attempts >= this.OTP_MAX_ATTEMPTS) {
      await this.prisma.verificationCode.delete({ where: { id: otpData.id } });
      throw new BadRequestException(
        'Too many incorrect attempts. Request a new code',
      );
    }

    // Verify OTP
    if (!(await bcrypt.compare(otp, otpData.code_hash))) {
      // Counting failures bounds brute force of the 6-digit code.
      await this.prisma.verificationCode.update({
        where: { id: otpData.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('Invalid OTP');
    }

    // Mark as verified
    await this.prisma.verificationCode.update({
      where: { id: otpData.id },
      data: { verifiedAt: new Date() },
    });

    return { message: 'OTP verified successfully', verified: true };
  }

  /**
   * Verify email using the registration/login OTP.
   */
  async verifyEmail(
    verifyOtpDto: VerifyOtpDto,
  ): Promise<{ message: string; verified: boolean; email_verified: boolean }> {
    const { email, otp } = verifyOtpDto;

    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      throw new BadRequestException('No OTP found for this email');
    }

    if (user.email_verified) {
      await this.prisma.verificationCode.deleteMany({
        where: { user_id: user.id, purpose: 'EMAIL_VERIFICATION' },
      });
      return {
        message: 'Email is already verified',
        verified: true,
        email_verified: true,
      };
    }

    const otpData = await this.prisma.verificationCode.findFirst({
      where: {
        user_id: user.id,
        purpose: 'EMAIL_VERIFICATION',
        verifiedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!otpData) {
      throw new BadRequestException('No OTP found for this email');
    }

    if (new Date() > otpData.expiresAt) {
      await this.prisma.verificationCode.delete({ where: { id: otpData.id } });
      throw new BadRequestException('OTP has expired');
    }

    if (otpData.attempts >= this.OTP_MAX_ATTEMPTS) {
      await this.prisma.verificationCode.delete({ where: { id: otpData.id } });
      throw new BadRequestException(
        'Too many incorrect attempts. Request a new code',
      );
    }

    if (!(await bcrypt.compare(otp, otpData.code_hash))) {
      await this.prisma.verificationCode.update({
        where: { id: otpData.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('Invalid OTP');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { email_verified: true },
      });
      await tx.verificationCode.deleteMany({
        where: { user_id: user.id, purpose: 'EMAIL_VERIFICATION' },
      });
    });

    return {
      message: 'Email verified successfully',
      verified: true,
      email_verified: true,
    };
  }

  async resendEmailVerificationCode(
    dto: ForgetPasswordDto,
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (!user || user.email_verified) {
      return {
        message:
          'If this email needs verification, an OTP has been sent to the email address',
      };
    }

    await this.createAndSendOtp(user, 'EMAIL_VERIFICATION');

    return {
      message:
        'If this email needs verification, an OTP has been sent to the email address',
    };
  }

  /**
   * Reset password
   */
  async resetPassword(
    resetPasswordDto: ResetPasswordDto,
  ): Promise<{ message: string }> {
    const { email, otp, new_password, confirm_password } = resetPasswordDto;

    // Check if passwords match
    if (new_password !== confirm_password) {
      throw new BadRequestException('Passwords do not match');
    }

    // Check if OTP is verified
    const user = await this.prisma.user.findUnique({ where: { email } });
    const otpData = user
      ? await this.prisma.verificationCode.findFirst({
          where: {
            user_id: user.id,
            purpose: 'PASSWORD_RESET',
            verifiedAt: { not: null },
            expiresAt: { gt: new Date() },
          },
          orderBy: { createdAt: 'desc' },
        })
      : null;

    // The reset must present the same code that was verified, so knowing a
    // victim's email during the verified window is not enough.
    if (!otpData || !(await bcrypt.compare(otp, otpData.code_hash))) {
      throw new UnauthorizedException('Please verify OTP first');
    }

    try {
      // Hash new password
      const hashedPassword = await bcrypt.hash(new_password, 12);

      await this.prisma.$transaction(async (tx) => {
        // Consuming the code first makes it single-use under concurrency.
        const consumed = await tx.verificationCode.deleteMany({
          where: { id: otpData.id },
        });
        if (consumed.count !== 1) {
          throw new UnauthorizedException('Please verify OTP first');
        }
        await tx.user.update({
          where: { id: user!.id },
          data: { hashed_password: hashedPassword },
        });
        await tx.verificationCode.deleteMany({
          where: { user_id: user!.id, purpose: 'PASSWORD_RESET' },
        });
      });

      this.logger.log(`Password reset for ${email}`);

      return { message: 'Password reset successfully' };
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      this.logger.error('Error during password reset:', error);
      throw new BadRequestException('Failed to reset password');
    }
  }

  /**
   * Generate access and refresh tokens
   */
  private generateTokens(userId: string, email: string, role: string) {
    const payload: TokenPayload = { sub: userId, email, role };

    const accessOptions = {
      secret: this.jwtConfiguration.secret,
      expiresIn: this.jwtConfiguration.expiresIn,
    } as JwtSignOptions;
    const refreshOptions = {
      secret: this.jwtConfiguration.refreshSecret,
      expiresIn: this.jwtConfiguration.refreshExpiresIn,
    } as JwtSignOptions;

    const access_token = this.jwtService.sign(payload, accessOptions);
    const refresh_token = this.jwtService.sign(payload, refreshOptions);

    return { access_token, refresh_token };
  }

  async refresh(refreshToken: string): Promise<AuthResponseDto> {
    let payload: TokenPayload;
    try {
      payload = this.jwtService.verify<TokenPayload>(refreshToken, {
        secret: this.jwtConfiguration.refreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const user = await this.prisma.user.findFirst({
      where: {
        id: payload.sub,
        is_blocked: false,
        deletedAt: null,
        email_verified: true,
      },
    });
    if (!user || (user.suspended_until && user.suspended_until > new Date())) {
      throw new UnauthorizedException('User is no longer active or verified');
    }
    return {
      ...this.generateTokens(user.id, user.email, user.role),
      user: this.mapUserToResponse(user),
    };
  }

  /**
   * Map user to response DTO
   */
  private mapUserToResponse(user: User): UserResponseDto {
    return {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      avatar_url: user.avatar_url,
      address: user.address,
      role: user.role,
      email_verified: user.email_verified,
      createdAt: user.createdAt,
    };
  }

  private emailUnverifiedResponse(
    email: string,
    message: string,
  ): EmailUnverifiedResponseDto {
    return {
      status: 'email_unverified',
      email,
      email_verified: false,
      message,
    };
  }

  private async createAndSendOtp(
    user: Pick<User, 'id' | 'email' | 'full_name'>,
    purpose: OtpPurpose,
  ) {
    const otp = randomInt(100000, 1000000).toString();
    const expiresAt = new Date();
    expiresAt.setMinutes(expiresAt.getMinutes() + this.OTP_EXPIRY_MINUTES);

    await this.prisma.verificationCode.deleteMany({
      where: { user_id: user.id, purpose },
    });
    await this.prisma.verificationCode.create({
      data: {
        user_id: user.id,
        purpose,
        code_hash: await bcrypt.hash(otp, 10),
        expiresAt,
      },
    });

    const isEmailVerification = purpose === 'EMAIL_VERIFICATION';
    const emailTemplate = isEmailVerification
      ? this.generateEmailVerificationTemplate(user.full_name, otp)
      : this.generateForgetPasswordTemplate(user.full_name, otp);

    await this.smtpProvider.sendMail({
      to: user.email,
      subject: isEmailVerification
        ? 'Verify Your Email OTP'
        : 'Password Reset OTP',
      html: emailTemplate,
    });

    this.logger.log(`${purpose} OTP sent to ${user.email}`);
  }

  /**
   * Generate forget password email template
   */
  private generateForgetPasswordTemplate(
    fullName: string,
    otp: string,
  ): string {
    return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Password Reset OTP</title>
        <style>
            body {
                font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                background-color: #f5f5f5;
                margin: 0;
                padding: 0;
            }
            .container {
                max-width: 600px;
                margin: 0 auto;
                background-color: #ffffff;
                border-radius: 8px;
                box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
                overflow: hidden;
            }
            .header {
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                color: white;
                padding: 40px 20px;
                text-align: center;
            }
            .header h1 {
                margin: 0;
                font-size: 24px;
                font-weight: 600;
            }
            .content {
                padding: 40px 20px;
                text-align: center;
            }
            .content p {
                color: #333;
                font-size: 16px;
                line-height: 1.6;
                margin: 15px 0;
            }
            .greeting {
                color: #667eea;
                font-weight: 600;
                font-size: 18px;
                margin-bottom: 20px;
            }
            .otp-box {
                background-color: #f9f9f9;
                border: 2px solid #667eea;
                border-radius: 8px;
                padding: 20px;
                margin: 30px 0;
            }
            .otp-text {
                font-size: 14px;
                color: #666;
                margin-bottom: 10px;
            }
            .otp-code {
                font-size: 36px;
                font-weight: bold;
                color: #667eea;
                letter-spacing: 5px;
                font-family: 'Courier New', monospace;
            }
            .expiry-warning {
                background-color: #fff3cd;
                border-left: 4px solid #ffc107;
                padding: 15px;
                margin: 20px 0;
                border-radius: 4px;
                text-align: left;
                font-size: 14px;
                color: #856404;
            }
            .footer {
                background-color: #f9f9f9;
                padding: 20px;
                text-align: center;
                border-top: 1px solid #e0e0e0;
                font-size: 12px;
                color: #666;
            }
            .security-note {
                background-color: #e8f5e9;
                border-left: 4px solid #4caf50;
                padding: 15px;
                margin: 20px 0;
                border-radius: 4px;
                text-align: left;
                font-size: 13px;
                color: #2e7d32;
            }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <h1>🔐 Password Reset Request</h1>
            </div>
            
            <div class="content">
                <p class="greeting">Hello ${fullName},</p>
                
                <p>We received a request to reset your password. If you didn't make this request, you can safely ignore this email.</p>
                
                <p>Use the following One-Time Password (OTP) to reset your password:</p>
                
                <div class="otp-box">
                    <div class="otp-text">Your OTP Code:</div>
                    <div class="otp-code">${otp}</div>
                </div>
                
                <div class="expiry-warning">
                    ⏰ <strong>Important:</strong> This OTP will expire in 10 minutes. Please use it soon.
                </div>
                
                <div class="security-note">
                    🔒 <strong>Security Note:</strong> Never share this OTP with anyone. Our team will never ask you for this code.
                </div>
                
                <p style="color: #666; font-size: 14px;">
                    If you didn't request a password reset, please <a href="#" style="color: #667eea; text-decoration: none;">change your account security settings</a> immediately.
                </p>
            </div>
            
            <div class="footer">
                <p>© 2026 Zhalen6. All rights reserved.</p>
                <p>This is an automated email, please do not reply to this email.</p>
            </div>
        </div>
    </body>
    </html>
    `;
  }

  private generateEmailVerificationTemplate(
    fullName: string,
    otp: string,
  ): string {
    return this.generateOtpTemplate({
      title: 'Verify Your Email',
      heading: 'Verify Your Email Address',
      fullName,
      otp,
      intro:
        'Thanks for creating your Zegify account. Use the following One-Time Password (OTP) to verify your email address.',
      codeLabel: 'Your Verification Code:',
      footerNote:
        'If you did not create a Zegify account, you can safely ignore this email.',
    });
  }

  private generateOtpTemplate({
    title,
    heading,
    fullName,
    otp,
    intro,
    codeLabel,
    footerNote,
  }: {
    title: string;
    heading: string;
    fullName: string;
    otp: string;
    intro: string;
    codeLabel: string;
    footerNote: string;
  }): string {
    return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title}</title>
        <style>
            body { font-family: Arial, sans-serif; background-color: #f5f5f5; margin: 0; padding: 0; }
            .container { max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden; }
            .header { background: #111827; color: white; padding: 32px 20px; text-align: center; }
            .header h1 { margin: 0; font-size: 24px; font-weight: 600; }
            .content { padding: 32px 20px; text-align: center; }
            .content p { color: #333; font-size: 16px; line-height: 1.6; margin: 15px 0; }
            .greeting { color: #111827; font-weight: 600; font-size: 18px; }
            .otp-box { background-color: #f9fafb; border: 2px solid #111827; border-radius: 8px; padding: 20px; margin: 30px 0; }
            .otp-text { font-size: 14px; color: #666; margin-bottom: 10px; }
            .otp-code { font-size: 36px; font-weight: bold; color: #111827; letter-spacing: 5px; font-family: 'Courier New', monospace; }
            .notice { background-color: #fff7ed; border-left: 4px solid #f97316; padding: 15px; margin: 20px 0; border-radius: 4px; text-align: left; font-size: 14px; color: #9a3412; }
            .footer { background-color: #f9f9f9; padding: 20px; text-align: center; border-top: 1px solid #e0e0e0; font-size: 12px; color: #666; }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header"><h1>${heading}</h1></div>
            <div class="content">
                <p class="greeting">Hello ${fullName},</p>
                <p>${intro}</p>
                <div class="otp-box">
                    <div class="otp-text">${codeLabel}</div>
                    <div class="otp-code">${otp}</div>
                </div>
                <div class="notice"><strong>Important:</strong> This OTP will expire in ${this.OTP_EXPIRY_MINUTES} minutes.</div>
                <p style="color: #666; font-size: 14px;">${footerNote}</p>
            </div>
            <div class="footer">
                <p>&copy; 2026 Zegify. All rights reserved.</p>
                <p>This is an automated email, please do not reply.</p>
            </div>
        </div>
    </body>
    </html>
    `;
  }
}
