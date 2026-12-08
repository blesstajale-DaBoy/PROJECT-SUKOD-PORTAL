import { integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: text('id').primaryKey(), // Firebase Auth UID
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type UserRecord = typeof users.$inferSelect;
export type NewUserRecord = typeof users.$inferInsert;

export const portalWorkspaces = pgTable('portal_workspaces', {
  id: text('id').primaryKey(),
  revision: integer('revision').notNull().default(1),
  updatedAtIso: text('updated_at_iso').notNull(),
  updatedBy: text('updated_by').notNull().default('system'),
  state: jsonb('state').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type PortalWorkspaceRecord = typeof portalWorkspaces.$inferSelect;
export type NewPortalWorkspaceRecord = typeof portalWorkspaces.$inferInsert;

export const portalBanners = pgTable('portal_banners', {
  id: text('id').primaryKey(),
  mimeType: text('mime_type').notNull(),
  fileName: text('file_name').notNull(),
  sourceUrl: text('source_url'),
  altText: text('alt_text'),
  versionStamp: text('version_stamp').notNull(),
  uploadedAtIso: text('uploaded_at_iso').notNull(),
  imageBase64: text('image_base64').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type PortalBannerRecord = typeof portalBanners.$inferSelect;
export type NewPortalBannerRecord = typeof portalBanners.$inferInsert;
