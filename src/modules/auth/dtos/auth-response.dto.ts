export class UserResponseDto {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  avatar_url?: string | null;
  address?: string | null;
  role: string;
  email_verified: boolean;
  createdAt: Date;
}

export class AuthResponseDto {
  access_token: string;
  refresh_token: string;
  user: UserResponseDto;
}

export class EmailUnverifiedResponseDto {
  status: 'email_unverified';
  email: string;
  email_verified: false;
  message: string;
}

export type AuthResultDto = AuthResponseDto | EmailUnverifiedResponseDto;
