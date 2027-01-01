import { describe, expect, it } from 'vitest';
import { compareVersions, newerPacks, parsePackIndex, parseRelease, type PackListing } from '../src/index.ts';

const REPO = 'kkraymei/comi-navi', base = `https://github.com/${REPO}/releases/`;
describe('检查更新', () => {
  it.each([['0.1.0', '0.1.0', 0], ['v0.2.0', '0.1.9', 1], ['0.10.0', '0.9.9', 1], ['1.0.0-rc.1', '1.0.0', -1], ['1.0.0-rc.10', '1.0.0-rc.9', 1], ['2026.12.31', '2026.8.1', 1], ['2026.12.31.1', '2026.12.31', 1], ['0.1.0+5', '0.1.0', 0]])('%s 与 %s', (a, b, want) => {
    expect(compareVersions(a, b)).toBe(want);
    expect(compareVersions(b, a)).toBe(want === 0 ? 0 : -want);
  });
  it('只接受来自本仓库的发布与安装包链接', () => {
    const ok = { tag_name: 'v0.2.0', html_url: `${base}tag/v0.2.0`, body: 'n', published_at: 't', assets: [{ name: 'evil.apk', browser_download_url: 'https://evil.example/x.apk' }, { name: 'CMMap-0.2.0.apk', browser_download_url: `${base}download/v0.2.0/CMMap-0.2.0.apk`, size: 5 }] };
    expect(parseRelease(ok, REPO)).toMatchObject({ version: '0.2.0', apk: { name: 'CMMap-0.2.0.apk', size: 5 } });
    for (const bad of [null, {}, { ...ok, html_url: 'https://evil.example/' }, { ...ok, draft: true }, { ...ok, prerelease: true }, { ...ok, tag_name: 'nightly' }]) expect(parseRelease(bad, REPO)).toBeNull();
  });
  it('列出新地图与较新版本，场馆在前', () => {
    const p = (x: Partial<PackListing>): PackListing => ({ type: 'event', id: 'c109', version: '1', name: 'n', file: 'events/a.json', size: 1, sha256: 'a'.repeat(64), ...x });
    const remote = parsePackIndex({ format: 'cmmap.index', schema: 1, packs: [p({ version: '2026.12.31' }), p({ id: 'c110' }), p({ type: 'venue', id: 'v', version: '2' }), p({ id: 'x', file: '../secret.json' }), p({ id: 'y', sha256: 'zz' })] });
    expect(remote.map((r) => r.id)).toEqual(['c109', 'c110', 'v']);
    expect(newerPacks(remote, [{ type: 'event', id: 'c109', version: '2026.12.31' }, { type: 'venue', id: 'v', version: '1' }]).map((r) => [r.id, r.installed])).toEqual([['v', '1'], ['c110', null]]);
    expect(parsePackIndex({ format: 'cmmap.index', schema: 2, packs: [] })).toEqual([]);
    // 要求更高版本的数据包单独放，旧版看不到，新版按自己的版本取
    const index = { format: 'cmmap.index', schema: 1, packs: [p({})], gated: [p({ id: 'cp', type: 'recipe', minApp: '0.5.1' }), p({ id: 'next', type: 'recipe', minApp: '0.6.0' }), p({ id: 'bad', type: 'recipe' })] };
    expect([undefined, '0.5.0', '0.5.1', '1.0.0'].map((v) => parsePackIndex(index, v).map((r) => r.id).sort())).toEqual([['c109'], ['c109'], ['c109', 'cp'], ['c109', 'cp', 'next']]);
  });
});
