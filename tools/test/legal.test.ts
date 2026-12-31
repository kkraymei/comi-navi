import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEGAL, LEGAL_LANGS } from '../../apps/navi/src/legal.ts';
import { ROOT } from '../paths.ts';

const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8');

describe('声明与隐私说明', () => {
  const disclaimer = read('DISCLAIMER.md'), privacy = read('PRIVACY.md');
  it.each(LEGAL_LANGS.map((l) => l.id))('%s：App 内的文字与仓库文件一致', (id) => {
    const { privacy: p, ...rest } = LEGAL[id];
    expect(privacy).toContain(p);
    for (const text of Object.values(rest)) expect(disclaimer).toContain(text);
  });
  it('写明联系与移除渠道', () => {
    for (const f of [disclaimer, read('NOTICE.md')]) expect(f).toMatch(/github\.com\/kkraymei\/[\w-]+\/issues/);
  });
  it('LICENSE 保持标准 MIT 全文，范围写在 NOTICE.md', () => {
    expect(read('LICENSE')).toMatch(/^MIT License\n/);
    expect(read('NOTICE.md')).toContain('Open Database License 1.0');
  });
  it('隐私说明列出的联网地址与内容安全策略一致', () => {
    const hosts = [...read('apps/navi/vite.config.ts').matchAll(/https:\/\/([\w.]+)/g)].map((m) => m[1]!);
    expect(hosts.length).toBeGreaterThan(0);
    for (const h of hosts) expect(privacy).toContain(h);
  });
  it('安装包只申请隐私说明里写的权限', () => {
    const names = [...read('apps/android/app/src/main/AndroidManifest.xml').matchAll(/uses-permission[^>]*android\.permission\.(\w+)/g)].map((m) => m[1]!);
    expect(names.filter((n) => !/^(INTERNET|ACCESS_(COARSE|FINE)_LOCATION)$/.test(n))).toEqual([]);
  });
});
