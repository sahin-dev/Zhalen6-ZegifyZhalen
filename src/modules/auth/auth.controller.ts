import { Controller, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { Public } from '../../common/decorators';
import {
  SignUpDto,
  SignInDto,
  ForgetPasswordDto,
  VerifyOtpDto,
  ResetPasswordDto,
  AuthResultDto,
  RefreshTokenDto,
} from './dtos';

// Credential and OTP endpoints are brute-force targets: 10 requests per
// minute per IP (override with AUTH_RATE_LIMIT_PER_MINUTE).
@Throttle({
  default: {
    limit: Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE) || 10,
    ttl: 60_000,
  },
})
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Register a new user
   * POST /auth/register
   */
  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() signUpDto: SignUpDto): Promise<AuthResultDto> {
    return this.authService.signUp(signUpDto);
  }

  /**
   * Sign in user
   * POST /auth/sign-in
   */
  @Public()
  @Post(['sign-in', 'signin'])
  @HttpCode(HttpStatus.OK)
  async signIn(@Body() signInDto: SignInDto): Promise<AuthResultDto> {
    return this.authService.signIn(signInDto);
  }

  /**
   * Forget password - sends OTP to email
   * POST /auth/forget-password
   */
  @Public()
  @Post('forget-password')
  @HttpCode(HttpStatus.OK)
  async forgetPassword(@Body() forgetPasswordDto: ForgetPasswordDto) {
    return this.authService.forgetPassword(forgetPasswordDto);
  }

  /**
   * Verify OTP
   * POST /auth/verify-otp
   */
  @Public()
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  async verifyOtp(@Body() verifyOtpDto: VerifyOtpDto) {
    return this.authService.verifyOtp(verifyOtpDto);
  }

  /**
   * Verify email after registration or unverified login
   * POST /auth/verify-email
   */
  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() verifyOtpDto: VerifyOtpDto) {
    return this.authService.verifyEmail(verifyOtpDto);
  }

  /**
   * Reset password after OTP verification
   * POST /auth/reset-password
   * Body: { email, otp, new_password, confirm_password }
   */
  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Public()
  @Post('resend-reset-code')
  @HttpCode(HttpStatus.OK)
  resendResetCode(@Body() dto: ForgetPasswordDto) {
    return this.authService.forgetPassword(dto);
  }

  @Public()
  @Post('resend-verification-code')
  @HttpCode(HttpStatus.OK)
  resendVerificationCode(@Body() dto: ForgetPasswordDto) {
    return this.authService.resendEmailVerificationCode(dto);
  }

  @Public()
  @Post('refresh-token')
  @HttpCode(HttpStatus.OK)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refresh_token);
  }
}
