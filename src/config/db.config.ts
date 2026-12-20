import { registerAs } from '@nestjs/config';

export const dbConfig = () => {
  const connection_string = process.env.DATABASE_URL?.trim();
  if (!connection_string) {
    throw new Error('DATABASE_URL must be set');
  }
  if (!/^mongodb(\+srv)?:\/\//.test(connection_string)) {
    throw new Error('DATABASE_URL must be a mongodb:// or mongodb+srv:// URL');
  }
  return { connection_string };
};

export default registerAs('db', dbConfig);
