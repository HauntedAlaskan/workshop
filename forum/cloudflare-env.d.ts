// Bindings and secrets available to the worker. Keep in sync with wrangler.jsonc and .dev.vars.example.
interface CloudflareEnv {
  DB: D1Database;
  UPLOADS: R2Bucket;
  KV: KVNamespace;
  SHOUTBOX: DurableObjectNamespace;
  NOTIFY: DurableObjectNamespace;
  ASSETS: Fetcher;
  WORKER_SELF_REFERENCE?: Fetcher;

  ENVIRONMENT?: string;
  SITE_URL: string;
  SESSION_SECRET: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  EMAIL_API_TOKEN?: string;
  EMAIL_FROM?: string;
  EMAIL_FROM_NAME?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  ADMIN_USERNAME?: string;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
}
