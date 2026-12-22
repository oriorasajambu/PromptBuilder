import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { compress } from 'hono/compress';
import { etag } from 'hono/etag';
import { secureHeaders } from 'hono/secure-headers';
import { APP_HEADER, APP_HEADER_VALUE, type Health } from '../shared/constants';
import { signedIn } from './auth';
import { ApiError, type Env, notFound, sameOrigin, type Services } from './context';
import { adminRoutes } from './routes/admin';
import { authRoutes } from './routes/auth';
import { characterRoutes, contentRoutes, promptRoutes } from './routes/library';

export interface AppOptions extends Services {
  pingDatabase: () => Promise<boolean>;
  /** Folder with the built website. Leave out to serve the API only. */
  webRoot?: string;
}

const JSON_MAX_BYTES = 256 * 1024;

export function createApp({ pingDatabase, webRoot, db, config, mailer }: AppOptions) {
  const app = new Hono<Env>();

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'blob:', 'data:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      referrerPolicy: 'no-referrer',
      strictTransportSecurity: config.APP_URL.startsWith('https:') ? 'max-age=31536000' : false,
    }),
  );
  app.use(compress());

  app.use('/api/*', async (c, next) => {
    c.set('db', db);
    c.set('config', config);
    c.set('mailer', mailer);
    await next();
    c.header(APP_HEADER, APP_HEADER_VALUE);
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'private, no-cache');
  });

  app.get('/api/health', async (c) => {
    const up = await pingDatabase();
    const body: Health = { status: up ? 'ok' : 'degraded', database: up ? 'up' : 'down' };
    return c.json(body, up ? 200 : 503);
  });

  app.use('/api/*', sameOrigin);
  const jsonLimit = bodyLimit({
    maxSize: JSON_MAX_BYTES,
    onError: () => {
      throw new ApiError(413, 'too_large');
    },
  });
  // Uploads set their own, higher limit.
  app.use('/api/*', (c, next) => (c.req.path === '/api/admin/images' ? next() : jsonLimit(c, next)));

  app.use('/api/content', etag());
  app.route('/api/auth', authRoutes);
  app.route('/api/content', contentRoutes);
  app.route('/api/characters', characterRoutes);
  app.route('/api/prompts', promptRoutes);
  app.route('/api/admin', adminRoutes);
  app.get(
    '/api/media/:file{[0-9a-f]{32}\\.webp}',
    signedIn,
    serveStatic({
      root: config.UPLOAD_DIR,
      rewriteRequestPath: (path) => path.replace('/api/media', ''),
      onFound: (_path, c) => c.header('Cache-Control', 'private, max-age=31536000, immutable'),
    }),
  );
  app.all('/api/*', () => {
    throw notFound();
  });

  if (webRoot) {
    app.use(
      '/assets/*',
      serveStatic({
        root: webRoot,
        onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=31536000, immutable'),
      }),
    );
    // A missing file must be a 404, not the HTML page.
    app.get('/assets/*', (c) => c.notFound());
    app.use('/images/*', serveStatic({ root: webRoot, onFound: (_path, c) => c.header('Cache-Control', 'public, max-age=86400') }));
    app.get('/images/*', (c) => c.notFound());
    app.use('*', serveStatic({ root: webRoot }));
    app.get('*', serveStatic({ root: webRoot, path: 'index.html' }));
  }

  app.onError((error, c) => {
    if (error instanceof ApiError) return error.getResponse();
    console.error(error);
    return c.json({ error: 'internal' }, 500);
  });

  return app;
}
