import { defineConfig } from 'vite';
import { createApiHandler } from './server/api.js';
import { loadEnvFile } from './server/env.js';

// The dev server mounts the same API handler as the production server, so
// `npm run dev` needs no second process.
function sketchApi() {
  let handler;
  return {
    name: 'sketch-to-trail-api',
    configureServer(server) {
      loadEnvFile(server.config.root + '/.env');
      handler = createApiHandler(process.env);
      server.middlewares.use((req, res, next) => {
        if (req.url.startsWith('/api/')) handler(req, res);
        else next();
      });
    },
    configurePreviewServer(server) {
      loadEnvFile(server.config.root + '/.env');
      handler = createApiHandler(process.env);
      server.middlewares.use((req, res, next) => {
        if (req.url.startsWith('/api/')) handler(req, res);
        else next();
      });
    },
  };
}

export default defineConfig({
  plugins: [sketchApi()],
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
});
