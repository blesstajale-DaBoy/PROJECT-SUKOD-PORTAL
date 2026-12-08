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
      idleTimeoutMillis: 10000,
      allowExitOnIdle: true,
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
        idleTimeoutMillis: 10000,
        allowExitOnIdle: true,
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
    idleTimeoutMillis: 10000,
    allowExitOnIdle: true,
    keepAlive: true,
  };
}

function isExpectedIdleDisconnect(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  const code = String(e?.code || '');
  const msg = String(e?.message || '').toLowerCase();
  return (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === '08006' ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('connection terminated') ||
    msg.includes('terminating connection') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('econnreset')
  );
}

function createManagedPool(): Pool {
  const managedPool = new Pool(buildPoolConfig());
  managedPool.on('error', (err) => {
    // Cloud SQL Developer Edition and serverless Postgres (Neon/Supabase) routinely close idle
    // sockets when scaling to zero; pg.Pool automatically evicts dead idle clients and reconnects.
    if (isExpectedIdleDisconnect(err)) {
      return;
    }
    console.warn('Database pool client notice:', err.message);
  });
  return managedPool;
}

const pool = globalThis._postgresPool ?? createManagedPool();

if (process.env.NODE_ENV !== 'production' || process.env.VERCEL) {
  globalThis._postgresPool = pool;
}

export const db = drizzle(pool, { schema });
export { pool };
