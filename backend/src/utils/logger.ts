import pino from 'pino';
export const logger = pino({
  level: process.env.NODE_ENV === 'test' ? 'silent' : 'info',
  redact: { paths: ['authorization', 'password', 'token', 'apiKey', 'email', 'req.headers.authorization'], censor: '[REDACTED]' },
  base: { service: 'aegis-api' },
});
