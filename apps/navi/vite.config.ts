// 版本号只在根目录的 package.json 维护，安装包与 App 内显示一致
import pkg from '../../package.json' with { type: 'json' };
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { extraLicenses, offline, packs, pdfAssets } from '../../tools/vite-plugins.ts';

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __WEB_URL__: JSON.stringify(process.env.CMMAP_WEB_URL ?? '') },
  plugins: [react(), packs(), pdfAssets(['cmaps', 'standard_fonts']), extraLicenses({ android: true }),
    // 只有检查更新会联网，且只允许访问 GitHub
    offline({ connect: ['https://api.github.com', 'https://raw.githubusercontent.com'] }),
  ],
  worker: { format: 'es' },
  build: { target: 'es2022', license: { fileName: 'licenses.md' }, chunkSizeWarningLimit: 1600 },
  server: { port: 5180, strictPort: true },
});
