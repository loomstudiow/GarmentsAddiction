import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';

function fastStaticModelsPlugin() {
  return {
    name: 'fast-static-models',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        if (cleanUrl.startsWith('/models/') || cleanUrl.startsWith('/garments/') || cleanUrl.startsWith('/draco/')) {
          const filePath = path.join(process.cwd(), 'public', cleanUrl);
          if (fs.existsSync(filePath)) {
            try {
              const stat = fs.statSync(filePath);
              if (stat.isFile()) {
                const ext = path.extname(filePath).toLowerCase();
                const mimeTypes = {
                  '.bin': 'application/octet-stream',
                  '.gltf': 'model/gltf+json',
                  '.glb': 'model/gltf-binary',
                  '.png': 'image/png',
                  '.jpg': 'image/jpeg',
                  '.jpeg': 'image/jpeg',
                  '.hdr': 'application/octet-stream',
                  '.obj': 'text/plain',
                  '.wasm': 'application/wasm',
                  '.js': 'text/javascript'
                };
                res.writeHead(200, {
                  'Content-Length': stat.size,
                  'Content-Type': mimeTypes[ext] || 'application/octet-stream',
                  'Access-Control-Allow-Origin': '*',
                  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
                  'Pragma': 'no-cache',
                  'Expires': '0'
                });
                fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 }).pipe(res);
                return;
              }
            } catch (e) {
              // fallback to vite standard middleware
            }
          }
        }
        next();
      });
    }
  };
}

function offlinePwaManifestPlugin() {
  let outDir = 'dist';
  return {
    name: 'offline-pwa-manifest',
    configResolved(config) {
      outDir = config.build?.outDir || 'dist';
    },
    closeBundle() {
      const distDir = path.resolve(process.cwd(), outDir);
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const assetsDir = path.join(distDir, 'assets');
      const builtAssets = fs.existsSync(assetsDir)
        ? fs.readdirSync(assetsDir).map((name) => `assets/${name}`)
        : [];

      const coreAssets = [
        './',
        'index.html',
        'manifest.webmanifest',
        'favicon.svg',
        'pwa-icon-192.png',
        'pwa-icon-512.png',
        'garments/oversized_tee_landing.jpg',
        'garments/hoodie_landing.jpg',
        'garments/oversized_tee.png',
        'garments/oversized_tee_back.png',
        'garments/hoodie.png',
        'garments/hoodie_back.png',
        ...builtAssets
      ];

      const cacheVersion = `v-${Date.now()}`;
      let swContent = fs.readFileSync(swPath, 'utf8');
      swContent = swContent.replace('__GA_CACHE_VERSION__', cacheVersion);
      swContent = swContent.replace(
        /\/\*__GA_CORE_ASSETS_START__\*\/[\s\S]*?\/\*__GA_CORE_ASSETS_END__\*\//,
        JSON.stringify(coreAssets, null, 2)
      );
      fs.writeFileSync(swPath, swContent, 'utf8');
      console.log(`[PWA] Injected ${coreAssets.length} core assets into dist/sw.js (${cacheVersion})`);
    }
  };
}

export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/GarmentsAddiction/' : '/',
  define: {
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString())
  },
  plugins: [react(), fastStaticModelsPlugin(), offlinePwaManifestPlugin()],
  server: {
    port: 3000,
    open: false,
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Expires': '0'
    },
    watch: {
      usePolling: true,
      interval: 300,
      ignored: ['**/dist/**']
    }
  },
  build: {
    minify: 'terser',
    sourcemap: false,
    terserOptions: {
      compress: {
        drop_debugger: true,
        passes: 2
      },
      mangle: {
        toplevel: false
      },
      format: {
        comments: false
      }
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/examples')) return 'three-addons';
          if (id.includes('node_modules/three')) return 'three-core';
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) return 'react-vendor';
          if (id.includes('node_modules/lucide-react')) return 'ui-icons';
        },
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]'
      }
    }
  }
}));
