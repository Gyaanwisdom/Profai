import express from 'express';
import cors from 'cors';
import router from './routes.js';

// Builds the Express app without binding a port, so the same code serves both
// `npm run dev` (which listens) and the Vercel serverless function (which does
// not). Keep everything here stateless — a serverless instance can be recycled
// between any two requests.

export const createApp = () => {
  const app = express();

  // In production only the deployed frontend should be able to call this API —
  // it fronts a funded sandbox wallet and a signing key. Left open in local dev.
  const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors(
      allowedOrigins?.length
        ? {
            // Withhold the header rather than throwing: the browser blocks the
            // response either way, and throwing turns every stray request into
            // a 500 with a stack trace in the logs.
            origin: (origin, callback) =>
              // Same-origin and server-to-server requests send no Origin header.
              callback(null, !origin || allowedOrigins.includes(origin))
          }
        : undefined
    )
  );

  // rawBody is needed to verify the webhook HMAC over the exact bytes received.
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      }
    })
  );

  app.use('/api', router);

  return app;
};
