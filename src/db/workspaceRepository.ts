import { eq, sql } from 'drizzle-orm';
import {
  db,
  isCloudSqlConfigured,
  isExternalPostgresConfigured,
} from './index.ts';
import {
  portalBanners,
  portalWorkspaces,
  type PortalBannerRecord,
  type PortalWorkspaceRecord,
} from './schema.ts';

export const MAIN_WORKSPACE_ID = 'sukod-bnhs-main';
export const MAIN_BANNER_ID = 'main';

export interface WorkspaceSnapshotInput {
  revision: number;
  updatedAtIso: string;
  updatedBy: string;
  state: Record<string, unknown>;
}

export interface BannerSnapshotInput {
  mimeType: string;
  fileName: string;
  sourceUrl?: string | null;
  altText?: string | null;
  versionStamp: string;
  uploadedAtIso: string;
  imageBase64: string;
}

function isTransientDbError(error: unknown): boolean {
  const err = error as
    | { code?: string; message?: string; cause?: { code?: string; message?: string } }
    | null;
  const code = String(err?.code || err?.cause?.code || '');
  const msg = String(err?.message || err?.cause?.message || '').toLowerCase();
  return (
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'ETIMEDOUT' ||
    code === '57P01' ||
    code === '57P02' ||
    code === '57P03' ||
    code === '08000' ||
    code === '08001' ||
    code === '08003' ||
    code === '08006' ||
    msg.includes('timeout') ||
    msg.includes('connection terminated') ||
    msg.includes('terminating connection') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('the database system is starting up')
  );
}

async function withTransientDbRetry<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (firstError) {
    if (!isTransientDbError(firstError)) {
      throw firstError;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return await operation();
  }
}

let externalSchemaReadyPromise: Promise<void> | null = null;

/**
 * Lazily ensures required tables exist when connected to a fresh external PostgreSQL
 * database (e.g., Neon or Supabase on Vercel) without requiring manual CLI migrations.
 * Skipped on AI Studio Cloud SQL where Drizzle UpdateSchema manages the schema.
 */
export async function ensureExternalSchemaReady(): Promise<void> {
  if (!isExternalPostgresConfigured()) return;
  if (externalSchemaReadyPromise) {
    await externalSchemaReadyPromise;
    return;
  }

  externalSchemaReadyPromise = withTransientDbRetry(async () => {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" text PRIMARY KEY NOT NULL,
        "email" text NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      );
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "portal_workspaces" (
        "id" text PRIMARY KEY NOT NULL,
        "revision" integer DEFAULT 1 NOT NULL,
        "updated_at_iso" text NOT NULL,
        "updated_by" text DEFAULT 'system' NOT NULL,
        "state" jsonb NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      );
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "portal_banners" (
        "id" text PRIMARY KEY NOT NULL,
        "mime_type" text NOT NULL,
        "file_name" text NOT NULL,
        "source_url" text,
        "alt_text" text,
        "version_stamp" text NOT NULL,
        "uploaded_at_iso" text NOT NULL,
        "image_base64" text NOT NULL,
        "updated_at" timestamp DEFAULT now() NOT NULL
      );
    `);
  }).catch((err) => {
    externalSchemaReadyPromise = null;
    throw err;
  });

  await externalSchemaReadyPromise;
}

export async function getWorkspaceRecord(
  workspaceId = MAIN_WORKSPACE_ID
): Promise<PortalWorkspaceRecord | null> {
  if (!isCloudSqlConfigured()) return null;
  try {
    await ensureExternalSchemaReady();
    return await withTransientDbRetry(async () => {
      const rows = await db
        .select()
        .from(portalWorkspaces)
        .where(eq(portalWorkspaces.id, workspaceId))
        .limit(1);
      return rows[0] ?? null;
    });
  } catch (error) {
    throw new Error('Failed to read workspace snapshot from database.', { cause: error });
  }
}

export async function upsertWorkspaceRecord(
  input: WorkspaceSnapshotInput,
  workspaceId = MAIN_WORKSPACE_ID
): Promise<PortalWorkspaceRecord> {
  if (!isCloudSqlConfigured()) {
    throw new Error('Shared database is not configured.');
  }

  const safeRevision =
    typeof input.revision === 'number' && Number.isFinite(input.revision) && input.revision >= 0
      ? Math.floor(input.revision)
      : 1;
  const safeUpdatedAtIso =
    typeof input.updatedAtIso === 'string' && input.updatedAtIso.trim()
      ? input.updatedAtIso.trim()
      : new Date().toISOString();
  const safeUpdatedBy =
    typeof input.updatedBy === 'string' && input.updatedBy.trim()
      ? input.updatedBy.trim().slice(0, 120)
      : 'portal-user';

  try {
    await ensureExternalSchemaReady();
    return await withTransientDbRetry(async () => {
      const [row] = await db
        .insert(portalWorkspaces)
        .values({
          id: workspaceId,
          revision: safeRevision,
          updatedAtIso: safeUpdatedAtIso,
          updatedBy: safeUpdatedBy,
          state: input.state,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: portalWorkspaces.id,
          set: {
            revision: safeRevision,
            updatedAtIso: safeUpdatedAtIso,
            updatedBy: safeUpdatedBy,
            state: input.state,
            updatedAt: new Date(),
          },
        })
        .returning();

      return row;
    });
  } catch (error) {
    throw new Error('Failed to save workspace snapshot to database.', { cause: error });
  }
}

export async function getBannerRecord(
  bannerId = MAIN_BANNER_ID
): Promise<PortalBannerRecord | null> {
  if (!isCloudSqlConfigured()) return null;
  try {
    await ensureExternalSchemaReady();
    return await withTransientDbRetry(async () => {
      const rows = await db
        .select()
        .from(portalBanners)
        .where(eq(portalBanners.id, bannerId))
        .limit(1);
      return rows[0] ?? null;
    });
  } catch (error) {
    throw new Error('Failed to read portal banner from database.', { cause: error });
  }
}

export async function upsertBannerRecord(
  input: BannerSnapshotInput,
  bannerId = MAIN_BANNER_ID
): Promise<PortalBannerRecord> {
  if (!isCloudSqlConfigured()) {
    throw new Error('Shared database is not configured.');
  }

  try {
    await ensureExternalSchemaReady();
    return await withTransientDbRetry(async () => {
      const [row] = await db
        .insert(portalBanners)
        .values({
          id: bannerId,
          mimeType: input.mimeType,
          fileName: input.fileName.slice(0, 200),
          sourceUrl: input.sourceUrl ? input.sourceUrl.slice(0, 1000) : null,
          altText: input.altText ? input.altText.slice(0, 240) : null,
          versionStamp: input.versionStamp.slice(0, 80),
          uploadedAtIso: input.uploadedAtIso,
          imageBase64: input.imageBase64,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: portalBanners.id,
          set: {
            mimeType: input.mimeType,
            fileName: input.fileName.slice(0, 200),
            sourceUrl: input.sourceUrl ? input.sourceUrl.slice(0, 1000) : null,
            altText: input.altText ? input.altText.slice(0, 240) : null,
            versionStamp: input.versionStamp.slice(0, 80),
            uploadedAtIso: input.uploadedAtIso,
            imageBase64: input.imageBase64,
            updatedAt: new Date(),
          },
        })
        .returning();

      return row;
    });
  } catch (error) {
    throw new Error('Failed to save portal banner to database.', { cause: error });
  }
}

export async function deleteBannerRecord(bannerId = MAIN_BANNER_ID): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  try {
    await ensureExternalSchemaReady();
    await withTransientDbRetry(async () => {
      await db.delete(portalBanners).where(eq(portalBanners.id, bannerId));
    });
  } catch (error) {
    throw new Error('Failed to delete portal banner from database.', { cause: error });
  }
}
