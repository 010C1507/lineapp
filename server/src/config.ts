function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing env ${name}`);
  return v;
}
const bool = (name: string, d = false) => (process.env[name] ?? String(d)).toLowerCase() === 'true';

export const config = {
  port: Number(env('PORT', '4000')),
  // Public URL where users open the app (e.g. https://chat.example.com)
  publicBaseUrl: env('PUBLIC_BASE_URL', 'http://localhost:8080').replace(/\/$/, ''),
  jwtSecret: env('JWT_SECRET', 'dev-insecure-secret-change-me'),
  databaseUrl: env('DATABASE_URL', 'postgres://chatra:chatra@localhost:5432/chatra'),
  redisUrl: process.env.REDIS_URL || '',
  devLogin: bool('DEV_LOGIN'),
  lineLogin: {
    channelId: env('LINE_LOGIN_CHANNEL_ID', ''),
    channelSecret: env('LINE_LOGIN_CHANNEL_SECRET', ''),
  },
  messaging: {
    channelSecret: env('LINE_MESSAGING_CHANNEL_SECRET', ''),
    accessToken: env('LINE_MESSAGING_ACCESS_TOKEN', ''),
  },
  oa: {
    allUsersAreAgents: bool('OA_AGENTS_ALL', true),
    agentLineUserIds: env('OA_AGENT_LINE_USER_IDS', '').split(',').map((s) => s.trim()).filter(Boolean),
  },
  storage: {
    driver: env('STORAGE_DRIVER', 'local') as 'local' | 's3',
    localDir: env('STORAGE_DIR', './data/uploads'),
    s3: {
      endPoint: env('S3_ENDPOINT', 'localhost'),
      port: Number(env('S3_PORT', '9000')),
      useSSL: bool('S3_USE_SSL'),
      accessKey: env('S3_ACCESS_KEY', ''),
      secretKey: env('S3_SECRET_KEY', ''),
      bucket: env('S3_BUCKET', 'chatra'),
      region: env('S3_REGION', ''),
    },
  },
  maxUploadBytes: Number(env('MAX_UPLOAD_MB', '50')) * 1024 * 1024,
  lineApiBase: env('LINE_API_BASE', 'https://api.line.me'),
  lineDataApiBase: env('LINE_DATA_API_BASE', 'https://api-data.line.me'),
};

export const lineLoginEnabled = () => Boolean(config.lineLogin.channelId && config.lineLogin.channelSecret);
export const messagingEnabled = () => Boolean(config.messaging.channelSecret && config.messaging.accessToken);
