jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

describe('AuthService password reset', () => {
  const user = { id: 'user-id', email: 'buyer@zegify.local' };
  let codeHash: string;

  beforeAll(async () => {
    codeHash = await bcrypt.hash('123456', 4);
  });

  function setup(code: Record<string, unknown> | null) {
    const tx = {
      verificationCode: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      user: { update: jest.fn() },
    };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      verificationCode: {
        findFirst: jest.fn().mockResolvedValue(code),
        update: jest.fn(),
        delete: jest.fn(),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const service = new AuthService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, prisma, tx };
  }

  const futureCode = () => ({
    id: 'code-id',
    code_hash: codeHash,
    attempts: 0,
    expiresAt: new Date(Date.now() + 60_000),
  });

  it('counts a wrong code as a failed attempt', async () => {
    const { service, prisma } = setup(futureCode());
    await expect(
      service.verifyOtp({ email: user.email, otp: '000000' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.verificationCode.update).toHaveBeenCalledWith({
      where: { id: 'code-id' },
      data: { attempts: { increment: 1 } },
    });
  });

  it('invalidates the code after too many failed attempts', async () => {
    const { service, prisma } = setup({ ...futureCode(), attempts: 5 });
    await expect(
      service.verifyOtp({ email: user.email, otp: '123456' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.verificationCode.delete).toHaveBeenCalledWith({
      where: { id: 'code-id' },
    });
  });

  it('refuses a reset that does not present the verified code', async () => {
    const { service, tx } = setup({ ...futureCode(), verifiedAt: new Date() });
    await expect(
      service.resetPassword({
        email: user.email,
        otp: '999999',
        new_password: 'NewPassword1!',
        confirm_password: 'NewPassword1!',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('resets the password and consumes the code with the verified OTP', async () => {
    const { service, tx } = setup({ ...futureCode(), verifiedAt: new Date() });
    await expect(
      service.resetPassword({
        email: user.email,
        otp: '123456',
        new_password: 'NewPassword1!',
        confirm_password: 'NewPassword1!',
      }),
    ).resolves.toEqual({ message: 'Password reset successfully' });
    expect(tx.verificationCode.deleteMany).toHaveBeenCalledWith({
      where: { id: 'code-id' },
    });
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'user-id' } }),
    );
  });
});

describe('AuthService email verification', () => {
  const baseUser = {
    id: 'user-id',
    full_name: 'Buyer User',
    email: 'buyer@zegify.local',
    phone: '+15551234567',
    role: 'BUYER',
    email_verified: false,
    is_blocked: false,
    hashed_password: '',
    avatar_url: null,
    address: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    terms_accepted_at: new Date(),
  };

  let hashedPassword: string;
  let codeHash: string;

  beforeAll(async () => {
    hashedPassword = await bcrypt.hash('Password123!', 4);
    codeHash = await bcrypt.hash('123456', 4);
  });

  function setup(userOverrides: Record<string, unknown> = {}) {
    const user = {
      ...baseUser,
      hashed_password: hashedPassword,
      ...userOverrides,
    };
    const tx = {
      user: { update: jest.fn().mockResolvedValue({}) },
      verificationCode: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue(user),
        findUnique: jest.fn().mockResolvedValue(user),
        create: jest.fn().mockResolvedValue(user),
      },
      verificationCode: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'code-id',
          code_hash: codeHash,
          attempts: 0,
          expiresAt: new Date(Date.now() + 60_000),
        }),
        create: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const smtpProvider = {
      sendMail: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AuthService(
      prisma as never,
      {} as never,
      smtpProvider as never,
      {} as never,
    );
    return { service, prisma, smtpProvider, tx, user };
  }

  it('creates an unverified account and sends an email verification OTP', async () => {
    const { service, prisma, smtpProvider, user } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(null);

    const response = await service.signUp({
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      password: 'Password123!',
      confirm_password: 'Password123!',
      accepted_terms: true,
    });

    expect(response).toEqual({
      status: 'email_unverified',
      email: user.email,
      email_verified: false,
      message:
        'Account created. Please verify your email with the OTP sent to your email address.',
    });
    expect(response).not.toHaveProperty('access_token');
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email_verified: false }),
      }),
    );
    expect(prisma.verificationCode.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user_id: user.id,
          purpose: 'EMAIL_VERIFICATION',
        }),
      }),
    );
    expect(smtpProvider.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: user.email,
        subject: 'Verify Your Email OTP',
      }),
    );
  });

  it('creates an account without a phone number', async () => {
    const { service, prisma, user } = setup({ phone: null });
    prisma.user.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.signUp({
        full_name: user.full_name,
        email: user.email,
        password: 'Password123!',
        accepted_terms: true,
      }),
    ).resolves.toMatchObject({ status: 'email_unverified' });

    // `{ phone: undefined }` would match every user, so it must be left out.
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { OR: [{ email: user.email }] },
    });
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: user.email, phone: undefined }),
      }),
    );
  });

  it('checks phone for duplicates when one is given', async () => {
    const { service, prisma, user } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(user);

    await expect(
      service.signUp({
        full_name: user.full_name,
        email: 'other@zegify.local',
        phone: user.phone,
        password: 'Password123!',
        accepted_terms: true,
      }),
    ).rejects.toMatchObject({
      response: {
        field: 'phone',
        message: 'This phone number is already linked to another account',
      },
    });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { OR: [{ email: 'other@zegify.local' }, { phone: user.phone }] },
    });
  });

  it('says the email is taken when the email matches', async () => {
    const { service, prisma, user } = setup();
    prisma.user.findFirst.mockResolvedValueOnce(user);

    await expect(
      service.signUp({
        full_name: user.full_name,
        email: user.email,
        phone: '+15550000000',
        password: 'Password123!',
        accepted_terms: true,
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { field: 'email', message: 'This email is already registered' },
    });
  });

  it('resends verification OTP and returns no token for unverified login', async () => {
    const { service, prisma, smtpProvider, user } = setup();

    const response = await service.signIn({
      email: user.email,
      password: 'Password123!',
    });

    expect(response).toEqual({
      status: 'email_unverified',
      email: user.email,
      email_verified: false,
      message:
        'Email is not verified. A new OTP has been sent to your email address.',
    });
    expect(response).not.toHaveProperty('access_token');
    expect(prisma.verificationCode.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ purpose: 'EMAIL_VERIFICATION' }),
      }),
    );
    expect(smtpProvider.sendMail).toHaveBeenCalledTimes(1);
  });

  it('verifies email and consumes verification codes', async () => {
    const { service, tx, user } = setup();

    await expect(
      service.verifyEmail({ email: user.email, otp: '123456' }),
    ).resolves.toEqual({
      message: 'Email verified successfully',
      verified: true,
      email_verified: true,
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { email_verified: true },
    });
    expect(tx.verificationCode.deleteMany).toHaveBeenCalledWith({
      where: { user_id: user.id, purpose: 'EMAIL_VERIFICATION' },
    });
  });

  it('counts a wrong email verification code as a failed attempt', async () => {
    const { service, prisma, user } = setup();

    await expect(
      service.verifyEmail({ email: user.email, otp: '000000' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.verificationCode.update).toHaveBeenCalledWith({
      where: { id: 'code-id' },
      data: { attempts: { increment: 1 } },
    });
  });
});
