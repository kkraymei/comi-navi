/**
 * 构建 Android 安装包：网页 → 同步到 Android 工程 → 编译并签名 → 校验 → release/
 *   npm run apk                    需要签名信息（见 docs/发布流程.md），得到可发布的安装包
 *   npm run apk -- --debug         调试包，不需要签名信息，可与正式版并存
 *   npm run apk -- --init-signing  首次使用：在 ~/.cmmap 生成签名密钥（只做一次，务必备份）
 * SDK 取自 ANDROID_HOME，JDK 取自 JAVA_HOME；只读取，不会往 SDK 里安装东西。
 */
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import type { EventPackage } from '@cmmap/core';
import { ROOT } from './paths.ts';

const args = process.argv.slice(2), win = process.platform === 'win32', exe = win ? '.exe' : '';
const die = (msg: string): never => { console.error(msg); process.exit(1); };

/** 环境变量优先；没有设置时在 conda 环境里找带 android-sdk 的那个 */
const condaEnvs = [path.join(os.homedir(), '.conda', 'envs'), ...'CDEF'.split('').map((d) => `${d}:\\conda-envs`)]
  .filter((d) => win && fs.existsSync(d)).flatMap((d) => fs.readdirSync(d).map((n) => path.join(d, n)));
const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk'), ...condaEnvs.map((d) => path.join(d, 'android-sdk'))]
  .find((d) => d && fs.existsSync(path.join(d, 'platforms', 'android-36'))) ?? die('找不到带 platforms/android-36 的 Android SDK，请设置 ANDROID_HOME');
const jdk = [process.env.JAVA_HOME, ...condaEnvs.flatMap((d) => [path.join(d, 'Library'), path.join(d, 'Library', 'lib', 'jvm')])]
  .find((d) => d && fs.existsSync(path.join(d, 'bin', `javac${exe}`))) ?? die('找不到 JDK 21，请设置 JAVA_HOME');

// 更名前生成的密钥在 ~/.cominavi，继续使用：换了密钥，已安装的用户就无法覆盖升级
const homes = ['.cmmap', '.cominavi'].map((d) => path.join(os.homedir(), d, 'signing.properties'));
const signingFile = process.env.CMMAP_SIGNING ?? process.env.COMINAVI_SIGNING ?? homes.find((f) => fs.existsSync(f)) ?? homes[0]!;
if (args.includes('--init-signing')) {
  if (fs.existsSync(signingFile)) die(`签名信息已经存在：${signingFile}。更换密钥会让已安装的用户无法覆盖升级，如确有需要请自行移走旧文件`);
  const dir = path.dirname(signingFile), store = path.join(dir, 'cmmap.jks'), pass = crypto.randomBytes(24).toString('base64url');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  execFileSync(path.join(jdk, 'bin', `keytool${exe}`), ['-genkeypair', '-keystore', store, '-storetype', 'PKCS12', '-alias', 'cmmap', '-keyalg', 'RSA', '-keysize', '4096', '-validity', '18250', '-dname', 'CN=CMMap', '-storepass:env', 'CN_PASS', '-keypass:env', 'CN_PASS'], { env: { ...process.env, CN_PASS: pass }, stdio: ['ignore', 'ignore', 'inherit'] });
  fs.writeFileSync(signingFile, `storeFile=cmmap.jks\nstorePassword=${pass}\nkeyAlias=cmmap\nkeyPassword=${pass}\n`, { mode: 0o600 });
  console.log(`已生成签名密钥：${dir}\n请把整个文件夹备份到安全的地方。丢失后无法再发布能覆盖安装的新版本；不要上传到仓库。`);
  process.exit(0);
}

const debug = args.includes('--debug');
if (!debug && !fs.existsSync(signingFile)) die(`没有签名信息：${signingFile}\n首次使用请先运行 npm run apk -- --init-signing，或用 --debug 构建调试包`);

const android = path.join(ROOT, 'apps', 'android');
const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: undefined, JAVA_HOME: jdk, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH}` };
const run = (title: string, cmd: string, a: string[], cwd: string) => {
  const t = performance.now(); console.log(`▶ ${title}`);
  const [file, argv] = win ? ['cmd.exe', ['/d', '/c', cmd, ...a]] : [cmd, a];
  const r = spawnSync(file, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status) die(`${(r.stdout + r.stderr).split('\n').slice(-60).join('\n')}\n${title} 失败`);
  console.log(`  ${((performance.now() - t) / 1000).toFixed(1)} s`);
  return r.stdout;
};
const navi = path.join(ROOT, 'apps', 'navi');
run('构建网页', 'npm', ['run', 'build'], navi);
run('同步到 Android 工程', 'npx', ['cap', 'sync', 'android'], navi);
run('编译并签名', win ? '.\\gradlew.bat' : './gradlew', [debug ? 'assembleDebug' : 'assembleRelease', '--console=plain', '--no-daemon', ...(args.includes('--verbose') ? ['--info'] : [])], android);

const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string;
const kind = debug ? 'debug' : 'release', from = path.join(android, 'app', 'build', 'outputs', 'apk', kind, `app-${kind}.apk`);
const outDir = path.join(ROOT, 'release'), out = path.join(outDir, `CMMap-${version}${debug ? '-debug' : ''}.apk`);
// 带摊位的展会包只能是自制的示例；由官方 PDF 生成的地图和 PDF 本身都不分发
const bare = (b: Uint8Array) => { const e = JSON.parse(Buffer.from(b).toString('utf8')) as EventPackage; return !!e.numbering.halls?.length && ![e.desks.no, e.corporate, e.blocks, e.structures, e.zones].some((x) => x.length); };
const files = unzipSync(fs.readFileSync(from), { filter: (f) => f.name.startsWith('assets/') });
const packed = Object.keys(files), extra = packed.filter((f) => /\.pdf$/i.test(f) || (/\.event\.json$/.test(f) && !f.endsWith('/demo.event.json') && !bare(files[f]!)));
if (extra.length || !packed.some((f) => f.endsWith('/demo.event.json'))) die(`安装包的地图数据不符合分发要求：${extra.join('、') || '缺少示例展会'}`);
fs.mkdirSync(outDir, { recursive: true }); fs.copyFileSync(from, out);

const bt = path.join(sdk, 'build-tools', fs.readdirSync(path.join(sdk, 'build-tools')).sort().at(-1)!);
const cert = execFileSync(path.join(jdk, 'bin', `java${exe}`), ['-jar', path.join(bt, 'lib', 'apksigner.jar'), 'verify', '--print-certs', out], { encoding: 'utf8' });
const badging = execFileSync(path.join(bt, `aapt2${exe}`), ['dump', 'badging', out], { encoding: 'utf8' });
const sha = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
if (!debug) fs.writeFileSync(`${out}.sha256`, `${sha}  ${path.basename(out)}\n`);
console.log(`\n${path.relative(ROOT, out)}  ${(fs.statSync(out).size / 1048576).toFixed(2)} MB`);
console.log(badging.split('\n').filter((l) => /^(package|sdkVersion|targetSdkVersion|minSdkVersion|uses-permission|application-debuggable)/.test(l)).map((l) => `  ${l.trim()}`).join('\n'));
console.log(cert.split('\n').filter((l) => /SHA-256 digest/.test(l)).map((l) => `  ${l.trim()}`).join('\n'));
console.log(`  文件 SHA-256: ${sha}`);
