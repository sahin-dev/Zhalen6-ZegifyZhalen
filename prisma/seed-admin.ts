import 'dotenv/config';

import * as bcrypt from 'bcrypt';
import { PrismaClient, UserRole } from '../generated/prisma/client';
import { withMongoNullDefaults } from '../src/prisma/mongo-null-defaults';

function requiredEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required to seed an administrator`);
  return value;
}

function requiredSecretVariable(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`${name} is required to seed an administrator`);
  }
  return value;
}

const connectionString = requiredEnvironmentVariable('DATABASE_URL');
const email = requiredEnvironmentVariable('ADMIN_SEED_EMAIL').toLowerCase();
const password = requiredSecretVariable('ADMIN_SEED_PASSWORD');
// Optional; when unset the admin's existing phone (if any) is left unchanged.
const phone = process.env.ADMIN_SEED_PHONE?.trim() || undefined;
const fullName = process.env.ADMIN_SEED_NAME?.trim() || 'Administrator';

if (password.trim().length < 12) {
  throw new Error('ADMIN_SEED_PASSWORD must be at least 12 characters long');
}

const prisma = withMongoNullDefaults(
  new PrismaClient({ datasourceUrl: connectionString }),
);

async function main() {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (
    existing &&
    existing.role !== UserRole.ADMIN &&
    existing.role !== UserRole.SUPER_ADMIN
  ) {
    throw new Error(
      'The configured admin email belongs to a non-admin account; refusing to change its role',
    );
  }

  const hashedPassword = await bcrypt.hash(password, 12);
  const admin = await prisma.user.upsert({
    where: { email },
    update: {
      full_name: fullName,
      phone,
      hashed_password: hashedPassword,
      email_verified: true,
      is_blocked: false,
      ...(existing?.role === UserRole.SUPER_ADMIN
        ? {}
        : { role: UserRole.ADMIN }),
    },
    create: {
      full_name: fullName,
      email,
      phone,
      hashed_password: hashedPassword,
      email_verified: true,
      role: UserRole.ADMIN,
    },
    select: { id: true, email: true, role: true },
  });

  console.log(`Administrator ${admin.email} is ready (role: ${admin.role}).`);
}

main()
  .catch((error: unknown) => {
    console.error('Administrator seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
