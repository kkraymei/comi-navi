import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VENUE_DIR = path.join(ROOT, 'packs/venues');
export const EVENT_DIR = path.join(ROOT, 'packs/events');
/** 布局规则：只有解析参数的地图工程。对应的展会地图由用户在自己的设备上用官方 PDF 生成，不随软件分发 */
export const RECIPE_DIR = path.join(ROOT, 'packs/recipes');
/** 本机下载的官方 PDF 与由它生成的地图，只供本机核对，已被 .gitignore 排除 */
export const LOCAL_DIR = path.join(ROOT, '.sources');
