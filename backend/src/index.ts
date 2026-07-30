// Must be the first import: ESM evaluates imports before this module's body, so
// calling dotenv.config() further down would leave process.env unpopulated for
// anything read while ./app.js and its dependencies are being loaded.
import 'dotenv/config';

import { createApp } from './app.js';

// Local development entrypoint only. On Vercel the app is imported directly by
// api/index.ts and never listens on a port.
const port = Number(process.env.PORT ?? 4000);

createApp().listen(port, () => {
  console.log(`PilotAI backend listening on http://localhost:${port}`);
});
