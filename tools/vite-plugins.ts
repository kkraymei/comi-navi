import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { indexJson, listPacks } from './pack-index.ts';
import { EVENT_DIR, ROOT } from './paths.ts';

/** 把 packs/ 下的数据包随应用一起提供：开发时由中间件读取，构建时复制到 dist/packs */
export function packs(o: { sample?: boolean } = {}): Plugin {
  // 编辑器另外带上示例展会的工程与配置图（均为自制）
  const files = () => [...listPacks(true).map((p) => ({ name: p.file, path: p.path })), ...(o.sample ? ['demo.project.json', 'demo.pdf'].map((name) => ({ name, path: path.join(EVENT_DIR, 'demo', name) })) : [])];
  return {
    name: 'cmmap-packs',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = /\/packs\/([\w.-]+\.(?:json|pdf))(?:\?.*)?$/.exec(req.url ?? '')?.[1], hit = files().find((f) => f.name === name);
        if (!hit && name !== 'index.json') return next();
        res.setHeader('content-type', name!.endsWith('.pdf') ? 'application/pdf' : 'application/json');
        res.end(hit ? fs.readFileSync(hit.path) : indexJson(listPacks(true)));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'packs/index.json', source: indexJson(listPacks(true)) });
      for (const f of files()) this.emitFile({ type: 'asset', fileName: `packs/${f.name}`, source: fs.readFileSync(f.path) });
    },
  };
}

/** 补齐 Vite 收集不到的许可：包内没有 LICENSE 文件的组件、随 PDF.js 分发的资源，以及 Android 原生组件。放在 offline() 之前 */
export function extraLicenses(o: { android?: boolean } = {}): Plugin {
  let out = '';
  const read = (p: string) => fs.readFileSync(path.join(ROOT, 'node_modules', p), 'utf8').trim().split(/\r?\n/).map((l) => l.trimEnd()).join('\n');
  return {
    name: 'cmmap-licenses',
    apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    writeBundle() {
      const file = path.join(out, 'licenses.md'), mit = read('react/LICENSE').replace(/^MIT License\s+Copyright.*$/m, '').replace(/^[\s\S]*?(?=Permission is hereby)/, '');
      const text = fs.readFileSync(file, 'utf8').replace(/(## qrcode-generator - [^\n]+\n)(?=\s*(## |$))/, (_, h: string) => `${h}\nCopyright (c) 2009 Kazuhiko Arase\n\n${mit}\n\nThe word 'QR Code' is registered trademark of DENSO WAVE INCORPORATED.\n`);
      const add: [string, string][] = [
        ['PDF.js CMap resources (BSD-3-Clause)', read('pdfjs-dist/cmaps/LICENSE').replaceAll('%%Copyright: ', '').replaceAll('%%Copyright:', '')],
        ['PDF.js standard fonts: Foxit (BSD-3-Clause)', read('pdfjs-dist/standard_fonts/LICENSE_FOXIT').replace(/^\/\/ ?/gm, '')],
        ['PDF.js standard fonts: Liberation (GPL-2.0 with font exception)', read('pdfjs-dist/standard_fonts/LICENSE_LIBERATION')],
        ...(o.android ? [
          ['Capacitor Android runtime (MIT, Android app only)', read('@capacitor/android/LICENSE')],
          ['AndroidX, Apache Cordova (Apache-2.0, Android app only)', 'Copyright The Android Open Source Project\nCopyright The Apache Software Foundation\n\nLicensed under the Apache License, Version 2.0. The full text appears above under pdfjs-dist, and at https://www.apache.org/licenses/LICENSE-2.0'],
        ] as [string, string][] : []),
        ['OpenStreetMap data (ODbL 1.0)', '© OpenStreetMap contributors. The venue map is derived from OpenStreetMap and is available under the Open Database License 1.0.\nhttps://www.openstreetmap.org/copyright\nhttps://opendatacommons.org/licenses/odbl/1-0/'],
      ];
      fs.writeFileSync(file, `${text.trimEnd()}\n\n${add.map(([h, b]) => `## ${h}\n\n${b.trim()}\n`).join('\n')}`);
    },
  };
}

/** 构建后扫描输出目录，生成带完整预缓存清单的 Service Worker。connect 是除自身外唯一允许访问的地址。 */
export function offline(o: { connect?: string[] } = {}): Plugin {
  let out = '';
  return {
    name: 'cmmap-offline',
    apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    transformIndexHtml: {
      order: 'post',
      handler: (html) => html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' blob: data:${o.connect?.length ? ` ${o.connect.join(' ')}` : ''}; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'" />`),
    },
    closeBundle() {
      if (!fs.existsSync(out)) return;
      const files: string[] = [];
      const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name !== 'sw.js' && !e.name.endsWith('.map')) files.push(p); } };
      walk(out);
      const rel = files.map((f) => path.relative(out, f).replaceAll('\\', '/')).sort();
      const h = crypto.createHash('sha256');
      for (const f of rel) h.update(f).update(fs.readFileSync(path.join(out, f)));
      const tpl = fs.readFileSync(path.join(ROOT, 'tools/sw.template.js'), 'utf8');
      const version = h.update(tpl).digest('hex').slice(0, 12);
      fs.writeFileSync(path.join(out, 'sw.js'), tpl.replace("'__VERSION__'", JSON.stringify(version)).replace('__FILES__', JSON.stringify(rel)));
      const kb = files.reduce((s, f) => s + fs.statSync(f).size, 0) / 1024;
      console.log(`离线缓存：${rel.length} 个文件，${(kb / 1024).toFixed(2)} MB，版本 ${version}`);
    },
  };
}

/** pdf.js 解析日文 PDF 需要的 CMap 与标准字体，随应用一起提供，离线可用。wasm 与 iccs 只在渲染图片时用到 */
export function pdfAssets(dirs = ['cmaps', 'standard_fonts', 'wasm', 'iccs']): Plugin {
  const root = path.join(ROOT, 'node_modules/pdfjs-dist');
  return {
    name: 'cmmap-pdf-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/pdfjs\/(cmaps|standard_fonts|wasm|iccs)\/([\w.-]+)$/.exec((req.url ?? '').split('?')[0]!);
        const f = m && path.join(root, m[1]!, m[2]!);
        if (!f || !fs.existsSync(f)) return next();
        res.setHeader('content-type', f.endsWith('.wasm') ? 'application/wasm' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
        res.end(fs.readFileSync(f));
      });
    },
    generateBundle() {
      for (const d of dirs) for (const f of fs.readdirSync(path.join(root, d))) this.emitFile({ type: 'asset', fileName: `pdfjs/${d}/${f}`, source: fs.readFileSync(path.join(root, d, f)) });
    },
  };
}
