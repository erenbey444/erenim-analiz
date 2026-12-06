import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createLocalApi } from './server/futbol-v2/http.mjs';
const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, 'FOOTBALL_V2_');
  const configure = server => {
    const { middleware, service } = createLocalApi(root, { env });
    server.middlewares.use(middleware);
    server.middlewares.use((req, res, next) => {
      if (req.url === '/') { res.writeHead(302, { Location: '/futbol-v2/' }); res.end(); } else next();
    });
    server.httpServer?.once('close', () => service.store.close());
  };
  const csp = `default-src 'self'; connect-src 'self' ws://127.0.0.1:5174 ws://localhost:5174; script-src 'self'${mode === 'development' ? " 'unsafe-inline'" : ''}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'`;
  return { plugins: [react(), { name: 'futbol-v2-local-isolation', configureServer: configure, configurePreviewServer: configure }],
    publicDir: false,
    server: { host: '127.0.0.1', port: 5174, strictPort: true,
      fs: { deny: ['**/.env', '**/.env.*', '**/.git/**', '**/.local/**', '**/*.{crt,pem}', '**/server/**', '**/scripts/**'] },
      headers: { 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff' } },
    preview: { host: '127.0.0.1', port: 4174, strictPort: true, headers: { 'Content-Security-Policy': csp } },
    build: { outDir: 'dist-futbol-v2', rollupOptions: { input: path.join(root, 'futbol-v2/index.html') } },
  };
});
