import { eq } from 'drizzle-orm';
import { db, isCloudSqlConfigured } from './index.ts';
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
  const err = error as { code?: string; message?: string; cause?: { code?: string; message?: string } } | null;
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

export async function getWorkspaceRecord(
  workspaceId = MAIN_WORKSPACE_ID
): Promise<PortalWorkspaceRecord | null> {
  if (!isCloudSqlConfigured()) return null;
  try {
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
    await withTransientDbRetry(async () => {
      await db.delete(portalBanners).where(eq(portalBanners.id, bannerId));
    });
  } catch (error) {
    throw new Error('Failed to delete portal banner from database.', { cause: error });
  }
}
