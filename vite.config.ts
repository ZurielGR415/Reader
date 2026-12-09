import { Readable } from 'node:stream';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Dev-only CORS proxy middleware (/__api_proxy?url=...) with streaming and timeout
 * so ExploreView connects quickly without CORS preflight delays in Mobile Preview.
 */
function catalogDevProxyPlugin(): Plugin {
  return {
    name: 'lumina-catalog-dev-proxy',
    configureServer(server) {
      server.middlewares.use('/__api_proxy', async (req, res) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 15000);
        req.on('close', () => {
          clearTimeout(timeoutId);
          controller.abort();
        });

        try {
          const reqUrl = new URL(req.url || '', 'http://localhost');
          const targetRaw = reqUrl.searchParams.get('url');
          if (!targetRaw) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Missing url query parameter' }));
            return;
          }

          const target = new URL(targetRaw);
          if (target.protocol !== 'http:' && target.protocol !== 'https:') {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Only http and https URLs are allowed' }));
            return;
          }

          const upstream = await fetch(target.toString(), {
            redirect: 'follow',
            signal: controller.signal,
            headers: {
              'User-Agent': 'LuminaReader/1.0',
              Accept: 'application/json, application/atom+xml, application/xml, text/xml, */*',
            },
          });

          clearTimeout(timeoutId);
          res.statusCode = upstream.status;
          const contentType = upstream.headers.get('content-type');
          const contentLength = upstream.headers.get('content-length');
          const contentDisposition = upstream.headers.get('content-disposition');

          if (contentType) res.setHeader('Content-Type', contentType);
          if (contentLength) res.setHeader('Content-Length', contentLength);
          if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);
          res.setHeader('Access-Control-Allow-Origin', '*');

          if (upstream.body) {
            const nodeStream = Readable.fromWeb(
              upstream.body as unknown as import('node:stream/web').ReadableStream
            );
            nodeStream.on('error', () => {
              if (!res.writableEnded) res.end();
            });
            nodeStream.pipe(res);
          } else {
            const buf = Buffer.from(await upstream.arrayBuffer());
            res.end(buf);
          }
        } catch (err) {
          clearTimeout(timeoutId);
          if (res.writableEnded) return;
          const isTimeout = err instanceof Error && err.name === 'AbortError';
          res.statusCode = isTimeout ? 504 : 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: isTimeout
                ? 'Tiempo de espera agotado al conectar con la API.'
                : err instanceof Error
                  ? err.message
                  : 'Proxy request failed',
            })
          );
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), catalogDevProxyPlugin()],
  server: {
    host: true,
    port: 5173,
  },
});
