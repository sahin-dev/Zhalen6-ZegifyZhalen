import { registerAs } from '@nestjs/config';

export const firebaseConfig = () => ({
  projectId: process.env.FIREBASE_PROJECT_ID,
  clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
  privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
  useApplicationDefault:
    process.env.FIREBASE_USE_APPLICATION_DEFAULT === 'true' ||
    Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS),
});

export default registerAs('firebase', firebaseConfig);
