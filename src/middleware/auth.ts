import type { NextFunction, Request, Response } from 'express';
import { getOrCreateUser } from '../db/users.ts';

export interface AuthenticatedUserContext {
  uid: string;
  email: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUserContext;
    }
  }
}

async function getAdminAuth() {
  const mod = await import('../lib/firebase-admin.ts');
  return mod.adminAuth;
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  try {
    const adminAuth = await getAdminAuth();
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email ?? '';
    await getOrCreateUser(decoded.uid, email);
    req.user = { uid: decoded.uid, email };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    next();
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    next();
    return;
  }

  try {
    const adminAuth = await getAdminAuth();
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email ?? '';
    await getOrCreateUser(decoded.uid, email);
    req.user = { uid: decoded.uid, email };
  } catch {
    // Optional auth: continue unauthenticated if token is absent/expired
  }
  next();
}
