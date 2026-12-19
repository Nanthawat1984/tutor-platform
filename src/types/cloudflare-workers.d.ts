declare module 'cloudflare:workers' {
  export const env: {
    DB?: import('../lib/auth/d1-session').D1SessionDatabase;
    PRIVATE_FILES?: import('../lib/catalog/teacher-documents').PrivateFiles;
    LINE_CHANNEL_SECRET?: string;
    LINE_CHANNEL_ACCESS_TOKEN?: string;
    LINE_LOGIN_CHANNEL_ID?: string;
    LINE_NOTIFICATIONS_ENABLED?: string;
    LINE_LIFF_ID?: string;
    GOOGLE_OAUTH_CLIENT_ID?: string;
    GOOGLE_OAUTH_CLIENT_SECRET?: string;
    AUTH_ORIGIN?: string;
    APP_URL?: string;
  };
}
