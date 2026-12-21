import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  port: parseInt(process.env.PORT || '4000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri: process.env.MONGODB_URI || '',
  allowDemoLogin: process.env.ALLOW_DEMO_LOGIN === 'true',
  jwt: {
    secret: process.env.JWT_SECRET || 'mafi_mushkil_secret_key_default',
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
    refreshSecret: process.env.JWT_REFRESH_SECRET || 'mafi_mushkil_refresh_secret_key_default',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },
  corsOrigin: process.env.CORS_ORIGIN || '*',
  support: {
    phone: (process.env.SUPPORT_PHONE || '').trim(),
    formattedPhone: (process.env.SUPPORT_FORMATTED_PHONE || process.env.SUPPORT_PHONE || '').trim(),
    whatsapp: (process.env.SUPPORT_WHATSAPP || '').trim(),
    formattedWhatsapp: (process.env.SUPPORT_FORMATTED_WHATSAPP || process.env.SUPPORT_WHATSAPP || '').trim(),
    email: (process.env.SUPPORT_EMAIL || '').trim(),
    workingHours: (process.env.SUPPORT_HOURS || 'Mon-Sat, 9am - 7pm').trim(),
  },
};
