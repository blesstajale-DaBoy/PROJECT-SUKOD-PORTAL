import type { IncomingMessage, ServerResponse } from 'http';
import { createApiApp } from '../server.ts';

let appInstance: ReturnType<typeof createApiApp> | null = null;
let initError: Error | null = null;

function getApp() {
  if (appInstance) return appInstance;
  if (initError) throw initError;
  try {
    appInstance = createApiApp();
    return appInstance;
  } catch (err) {
    initError = err instanceof Error ? err : new Error(String(err));
    throw initError;
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    // Restore original /api/... path when invoked via Vercel rewrite (/api/(.*) -> /api/index?__api_path=$1)
    if (typeof req.url === 'string') {
      const parsed = new URL(req.url, 'http://localhost');
      const rewrittenPath = parsed.searchParams.get('__api_path');
      if (
        rewrittenPath !== null &&
        (parsed.pathname === '/api/index' ||
          parsed.pathname === '/api/index.js' ||
          parsed.pathname === '/api/index.ts' ||
          parsed.pathname === '/api')
      ) {
        parsed.searchParams.delete('__api_path');
        const remainingQuery = parsed.searchParams.toString();
        const cleanSubpath = rewrittenPath.replace(/^\/+/, '');
        req.url = `/api/${cleanSubpath}${remainingQuery ? `?${remainingQuery}` : ''}`;
      }
    }

    const app = getApp();
    return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
  } catch (err) {
    console.error(
      'API serverless handler initialization error:',
      err instanceof Error ? err.message : err
    );
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: 'The portal sync API failed to initialize on the server.',
      })
    );
  }
}
