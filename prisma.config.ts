import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// MongoDB uses `prisma db push` instead of SQL migrations. The connection URL
// is read from DATABASE_URL by the datasource block in prisma/schema.prisma.
export default defineConfig({
  schema: 'prisma/',
  migrations: {
    seed: 'tsc --project tsconfig.json && node dist/prisma/seed.js',
  },
});
