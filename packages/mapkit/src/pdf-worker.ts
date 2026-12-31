// 先补齐旧 WebView 缺少的功能，再载入 PDF.js 自己的 Worker
import './compat.ts';
import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';
