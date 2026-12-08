import { db } from './index.ts';
import { users, type UserRecord } from './schema.ts';
import { ensureExternalSchemaReady } from './workspaceRepository.ts';

export async function getOrCreateUser(uid: string, email: string): Promise<UserRecord> {
  const safeUid = uid.trim();
  const safeEmail = email.trim();
  if (!safeUid) {
    throw new Error('User ID is required.');
  }

  try {
    await ensureExternalSchemaReady();
    const [user] = await db
      .insert(users)
      .values({ id: safeUid, email: safeEmail })
      .onConflictDoUpdate({
        target: users.id,
        set: { email: safeEmail, updatedAt: new Date() },
      })
      .returning();

    return user;
  } catch (error) {
    throw new Error('Failed to persist user profile.', { cause: error });
  }
}
