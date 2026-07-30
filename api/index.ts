import 'dotenv/config';
import { createApp } from '../backend/src/app.js';

// Vercel serverless entrypoint. `vercel.json` rewrites every /api/* request
// here, and the Express app matches the original path because it mounts its
// router at /api.
//
// The app is built once per instance and reused across warm invocations, so
// keep createApp() cheap and free of per-request state.
const app = createApp();

export default app;
