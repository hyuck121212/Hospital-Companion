import react from '@vitejs/plugin-react';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** 음성인식 실행 파일을 CDN이 아니라 이 사이트에서 제공하고, 배포본에는 외부 전송을 막는 보안 정책을 넣는다. */
function local(): Plugin {
  const api = process.env.VITE_API_ORIGIN ?? '';
  const csp = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; connect-src 'self' blob: ${api}; base-uri 'self'; form-action 'none'; object-src 'none'`;
  return {
    name: 'hospital-companion-local',
    buildStart() {
      mkdirSync('public/ort', { recursive: true });
      for (const f of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) { const a = `node_modules/onnxruntime-web/dist/${f}`, b = `public/ort/${f}`; if (!existsSync(b) || statSync(a).size !== statSync(b).size) copyFileSync(a, b); }
    },
    transformIndexHtml: { order: 'pre', handler: (html, ctx) => ctx.server ? html : html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${csp}" />`) },
    closeBundle() {
      if (!existsSync('dist/index.html')) return; // 묶기에 실패했을 때 진짜 오류를 가리지 않는다
      // 묶음 도구가 만든 같은 실행 파일의 사본(27MB)은 쓰이지 않으므로 뺀다. ort/ 폴더의 것만 쓴다.
      if (existsSync('dist/assets')) for (const f of readdirSync('dist/assets')) if (/^ort-wasm.*\.wasm$/.test(f)) rmSync(`dist/assets/${f}`);
      if (existsSync('dist/sw.js')) writeFileSync('dist/sw.js', readFileSync('dist/sw.js', 'utf8').replace('__BUILD__', String(Date.now())).replace("['__FILES__']", JSON.stringify(['./', 'config.json', 'icon.svg', 'manifest.webmanifest', ...readdirSync('dist/assets').map(f => `assets/${f}`)])));
    },
  };
}
export default defineConfig({
  base: './',
  plugins: [react(), local()],
  worker: { format: 'es' },
  server: { port: 5179, strictPort: true },
  preview: { port: 4783, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
} as Parameters<typeof defineConfig>[0]);
