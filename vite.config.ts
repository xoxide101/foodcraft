import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ and mirrors compiled assets into prebuilt/
      // so static Apache/Nginx/QNAP PHP web servers (like /craft/foodcraft/) can
      // boot the full compiled FoodCraft React app without Node.js or Docker.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }

          // Emit ./prebuilt/assets + ./prebuilt/manifest.json for zero-Node Apache/PHP deployments
          const distBundleAssets = path.resolve(distDir, 'assets');
          const distHtmlPath = path.resolve(distDir, 'index.html');
          if (fs.existsSync(distBundleAssets) && fs.existsSync(distHtmlPath)) {
            const prebuiltDir = path.resolve(__dirname, 'prebuilt');
            const prebuiltAssets = path.resolve(prebuiltDir, 'assets');
            fs.rmSync(prebuiltDir, {recursive: true, force: true});
            fs.mkdirSync(prebuiltAssets, {recursive: true});
            fs.cpSync(distBundleAssets, prebuiltAssets, {recursive: true, force: true});

            const builtHtml = fs.readFileSync(distHtmlPath, 'utf8');
            const jsMatches = Array.from(
              builtHtml.matchAll(/<script[^>]+type="module"[^>]+src="\.\/assets\/([^"]+)"/gi)
            ).map((m) => `./prebuilt/assets/${m[1]}`);
            const cssMatches = Array.from(
              builtHtml.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\.\/assets\/([^"]+)"/gi)
            ).map((m) => `./prebuilt/assets/${m[1]}`);

            fs.writeFileSync(
              path.resolve(prebuiltDir, 'manifest.json'),
              JSON.stringify(
                {
                  generatedAt: new Date().toISOString(),
                  js: jsMatches[0] || '',
                  css: cssMatches,
                },
                null,
                2
              ),
              'utf8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
