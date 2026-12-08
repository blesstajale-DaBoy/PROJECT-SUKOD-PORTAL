import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

function getExternalPostgresUrl(): string {
  const candidates = [
    process.env.POSTGRES_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL_NON_POOLING,
    process.env.NEON_DATABASE_URL,
    process.env.SUPABASE_DB_URL,
    process.env.DATABASE_URL,
  ];
  for (const raw of candidates) {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed && /^postgres(?:ql)?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return '';
}

export function isAiStudioCloudSqlConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST &&
      process.env.SQL_USER &&
      process.env.SQL_PASSWORD &&
      process.env.SQL_DB_NAME
  );
}

export function isExternalPostgresConfigured(): boolean {
  return !isAiStudioCloudSqlConfigured() && Boolean(getExternalPostgresUrl());
}

export function isCloudSqlConfigured(): boolean {
  return isAiStudioCloudSqlConfigured() || isExternalPostgresConfigured();
}

function buildPoolConfig(): PoolConfig {
  const maxConnections = process.env.VERCEL ? 3 : 10;

  // Priority 1: AI Studio / Cloud Run Cloud SQL (Object Method via SQL_* env vars)
  if (isAiStudioCloudSqlConfigured()) {
    const useSsl = String(process.env.SQL_SSL || '').toLowerCase() === 'true';
    const portNum = Number(process.env.SQL_PORT);
    return {
      host: process.env.SQL_HOST,
      port: Number.isFinite(portNum) && portNum > 0 ? portNum : 5432,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
      max: maxConnections,
      connectionTimeoutMillis: 30000,
      idleTimeoutMillis: 30000,
      keepAlive: true,
    };
  }

  // Priority 2: External PostgreSQL (Neon / Supabase / Vercel Postgres) parsed into Object Method
  const externalUrl = getExternalPostgresUrl();
  if (externalUrl) {
    try {
      const parsed = new URL(externalUrl);
      const host = parsed.hostname;
      const port = parsed.port ? Number(parsed.port) : 5432;
      const user = decodeURIComponent(parsed.username || '');
      const password = decodeURIComponent(parsed.password || '');
      const database = decodeURIComponent((parsed.pathname || '').replace(/^\/+/, ''));
      const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
      const optionsParam = parsed.searchParams.get('options') || '';
      const isLocalHost =
        host === 'localhost' || host === '127.0.0.1' || host === '::1';
      const disableSsl = sslMode === 'disable' || isLocalHost;

      return {
        host,
        port: Number.isFinite(port) && port > 0 ? port : 5432,
        user,
        password,
        database,
        ...(optionsParam ? { options: optionsParam } : {}),
        ...(disableSsl ? {} : { ssl: { rejectUnauthorized: false } }),
        max: maxConnections,
        connectionTimeoutMillis: 30000,
        idleTimeoutMillis: 20000,
        keepAlive: true,
      };
    } catch {
      console.error('Invalid external PostgreSQL URL configuration.');
    }
  }

  // Fallback placeholder config (no connection attempted unless isCloudSqlConfigured() is true)
  return {
    host: process.env.SQL_HOST,
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    database: process.env.SQL_DB_NAME,
    max: maxConnections,
    connectionTimeoutMillis: 30000,
    idleTimeoutMillis: 30000,
    keepAlive: true,
  };
}

const pool = globalThis._postgresPool ?? new Pool(buildPoolConfig());

pool.on('error', (err) => {
  console.error('Unexpected idle database client error:', err.message);
});

if (process.env.NODE_ENV !== 'production' || process.env.VERCEL) {
  globalThis._postgresPool = pool;
}

export const db = drizzle(pool, { schema });
export { pool };
