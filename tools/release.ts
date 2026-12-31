/**
 * 发布当前版本：核对安装包，推送临时资产分支与标签，由 GitHub Actions 建立 Release。
 *   npm run apk && npm run release            加 --dry-run 只检查不推送
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './paths.ts';

const dry = process.argv.includes('--dry-run');
const git = (args: string[], input?: string) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit'] }).trim();
const need = (ok: unknown, msg: string) => { if (!ok) { console.error(msg); process.exit(1); } };

const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version as string, tag = `v${version}`;
const name = `CMMap-${version}.apk`, apk = path.join(ROOT, 'release', name);
need(fs.existsSync(apk) && fs.existsSync(`${apk}.sha256`), `没有 release/${name}，请先运行 npm run apk`);
need(fs.readFileSync(`${apk}.sha256`, 'utf8').startsWith(crypto.createHash('sha256').update(fs.readFileSync(apk)).digest('hex')), '安装包与 .sha256 不一致，请重新构建');
need(new RegExp(`^## ${version.replaceAll('.', '\\.')}\\b`, 'm').test(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')), `CHANGELOG.md 里没有 ${version} 的说明`);
need(git(['status', '--porcelain']) === '', '还有未提交的改动');
git(['fetch', '--quiet', '--tags', 'origin', 'main']);
need(git(['rev-parse', 'HEAD']) === git(['rev-parse', 'origin/main']), '请先把当前提交推送到 main');
need(git(['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]) === '', `标签 ${tag} 已经存在`);
if (dry) { console.log(`检查通过，可以发布 ${tag}`); process.exit(0); }

// 只含两个文件的独立提交，不影响工作区和 main 的历史
const tree = [name, `${name}.sha256`].map((f) => `100644 blob ${git(['hash-object', '-w', path.join(ROOT, 'release', f)])}\t${f}`).join('\n');
const commit = git(['commit-tree', git(['mktree'], `${tree}\n`), '-m', `${tag} 安装包（临时，发布后删除）`]);
git(['push', '--quiet', 'origin', `${commit}:refs/heads/assets/${tag}`]);
if (git(['tag', '--list', tag]) === '') git(['tag', '-a', tag, '-m', `CMMap ${version}`]);
git(['push', '--quiet', 'origin', `refs/tags/${tag}`]);
console.log(`已推送 ${tag}。约一分钟后 Release 会出现在仓库的 Releases 页；失败原因见 Actions 页`);
