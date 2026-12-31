import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyInfo, canonical, csvToExchange, decodeBundle, emptyInfo, encodeBundle, exchangeToCsv, exportInfo, fixPlace, guessColumns, isInfoTable, knownIds, parseDelimited, phaseOf, previewInfo, readExchangeText, readExchangeZip, sessionPlan, tableToExchange, undoInfo, validateExchange, confirmKey, cleanCode,
  type Entry, type ExchangeContext, type ExchangeFile, type InfoActivity, type InfoPlace, type InfoSession, type InfoStore, type InfoTableOptions,
} from '../src/index.ts';
import { demo, graph, index, venue } from './fixtures.ts';

const doc = (f: string) => fs.readFileSync(new URL(`../../../docs/${f}`, import.meta.url), 'utf8');
const example: ExchangeContext = { eventId: 'example-2026', timezone: 'Asia/Tokyo', days: [{ date: '2026-12-30' }, { date: '2026-12-31' }] };
const ctx: ExchangeContext = { eventId: 'demo', timezone: demo.timezone, days: demo.days };
const D1 = demo.days[0]!.date;
const place = (id: string, locator: InfoPlace['locator'], more: Partial<InfoPlace> = {}): InfoPlace => ({ id, name: `示例${id}`, confidence: 'unknown', state: 'active', sourceIds: [], locator, dates: [D1], ...more });
const session = (id: string, more: Partial<InfoSession> = {}): InfoSession => ({ id, date: D1, kind: 'range', start: '11:00', end: '12:00', confidence: 'unknown', state: 'active', sourceIds: [], ...more });
const activity = (id: string, more: Partial<InfoActivity> = {}): InfoActivity => ({ id, name: `活动${id}`, kind: 'photo', confidence: 'unknown', state: 'active', sourceIds: [], participants: [], sessions: [session('s1')], visitRule: 'any_one', ...more });
const file = (more: Partial<ExchangeFile> = {}): ExchangeFile => ({ format: 'cmmap.import', schema: 1, eventId: 'demo', timezone: demo.timezone, datasetId: 'test.set', revision: 1, generatedAt: '2027-04-01T00:00:00+09:00', sources: [], places: [], activities: [], materials: [], ...more });
const load = (store: InfoStore, f: ExchangeFile) => { const ch = previewInfo(store, f, ctx); return { ch, ...applyInfo(store, f, ch, new Set(ch.map((c) => `${c.type}:${c.id}`))) }; };
const codes = (f: unknown, c = ctx) => validateExchange(f, c).rejected.flatMap((r) => r.issues.map((i) => i.code));

describe('活动资料：校验', () => {
  it('规范附带的 JSON 与无损 CSV 语义一致，也能互相转换', () => {
    const a = validateExchange(readExchangeText(doc('IMPORT.example.json')), { ...example, strict: true }), b = validateExchange(readExchangeText(doc('IMPORT.example.csv')), { ...example, strict: true });
    expect(a.rejected).toEqual([]);
    expect(a.file.activities.length).toBeGreaterThan(1);
    expect(b.file).toEqual(a.file);
    for (const sep of [',', '\t'] as const) expect(csvToExchange('\ufeff' + exchangeToCsv(a.file, sep))).toEqual(a.file);
  });
  it('文件头不对就整份拒绝', () => {
    expect(() => validateExchange(file({ eventId: 'c109' }), ctx)).toThrow('c109');
    expect(() => validateExchange(file({ timezone: 'Asia/Shanghai' }), ctx)).toThrow('时区');
    expect(() => validateExchange({ ...file(), schema: 2 }, ctx)).toThrow('版本');
    expect(() => validateExchange(file({ revision: 0 }), ctx)).toThrow('revision');
    expect(() => validateExchange({ ...file(), places: undefined }, ctx)).toThrow('places');
  });
  it('有问题的条目单独拒绝，引用它的也一起停下，其余照常', () => {
    const r = validateExchange(file({ places: [place('ok', { kind: 'unknown' }), place('bad', { kind: 'circle' }), place('far', { kind: 'unknown' }, { dates: ['2027-06-01'] })], activities: [activity('a', { placeId: 'bad' }), activity('b', { placeId: 'ok' })] }), ctx);
    expect(r.file.places.map((x) => x.id)).toEqual(['ok']);
    expect(r.file.activities.map((x) => x.id)).toEqual(['b']);
    expect(r.rejected.map((x) => x.id).sort()).toEqual(['a', 'bad', 'far']);
  });
  it('时间类型与填写的时间必须一致', () => {
    for (const s of [session('s1', { end: '10:00' }), session('s1', { kind: 'start_only' }), session('s1', { kind: 'unknown' }), session('s1', { start: '25:00' }), session('s1', { date: '2027-05-32' }), session('s1', { arrivalBy: '13:00', kind: 'fixed' })]) expect(codes(file({ activities: [activity('a', { sessions: [s] })] })).length).toBeGreaterThan(0);
    const { end: _e, ...open } = session('s1', { kind: 'start_only' });
    expect(codes(file({ activities: [activity('a', { sessions: [open] })] }))).toEqual([]);
  });
  it('已确认必须有来源；来源只能是网页链接；编号不能重复', () => {
    expect(codes(file({ places: [place('a', { kind: 'unknown' }, { confidence: 'confirmed' })] }))).toContain('source');
    for (const url of ['javascript:alert(1)', 'file:///c:/x', 'data:text/html,x']) expect(codes(file({ sources: [{ id: 's', title: 'x', url, kind: 'user', retrievedAt: '2027-04-01T00:00:00Z' }] })).length).toBeGreaterThan(0);
    expect(codes(file({ places: [place('a', { kind: 'unknown' }), place('a', { kind: 'unknown' })] }))).toEqual(['duplicate-id']);
    expect(codes(file({ activities: [activity('a', { participants: [{ name: '甲', kind: 'guest_coser', sourceIds: [], sessionIds: ['none'] }] })] }))).toEqual(['reference']);
  });
  it('不认识的字段：平时列出并去掉，严格模式拒绝；不会写进原型', () => {
    const f = JSON.parse(JSON.stringify(file({ places: [place('a', { kind: 'unknown' })] }))) as ExchangeFile;
    Object.assign(f.places[0]!, { phone: '000' });
    const r = validateExchange(f, ctx);
    expect(r.issues.map((x) => x.code)).toEqual(['unknown-field']);
    expect('phone' in r.file.places[0]!).toBe(false);
    expect(validateExchange(f, { ...ctx, strict: true }).file.places).toEqual([]);
    const evil = JSON.parse(`{"id":"b","name":"b","confidence":"unknown","state":"active","sourceIds":[],"locator":{"kind":"unknown"},"dates":["${D1}"],"__proto__":{"x":1}}`) as InfoPlace;
    validateExchange(file({ places: [evil] }), ctx);
    expect(({} as { x?: number }).x).toBeUndefined();
  });
  it('没有闭合的引号报错，不会悄悄吞掉后面的行', () => {
    const t = exchangeToCsv(file({ places: [place('a', { kind: 'unknown' })] }));
    expect(() => csvToExchange(t.replace(/"\r\n$/, '\r\n'))).toThrow('引号');
    expect(parseDelimited('a,"b\nc"\nd,e', ',')).toEqual([['a', 'b\nc'], ['d', 'e']]);
  });
});

describe('活动资料：更新', () => {
  const v1 = file({ places: [place('p', { kind: 'unknown' }, { note: '原说明' })], activities: [activity('a', { placeId: 'p', sessions: [session('s1'), session('s2', { start: '14:00', end: '15:00' })] })] });
  it('重复导入没有变化；同版本内容不同停下；旧版本跳过', () => {
    const a = load(emptyInfo('demo'), v1);
    expect(a.added).toBe(2);
    const b = load(a.store, v1);
    expect(b.ch.map((x) => x.status)).toEqual(['same', 'same']);
    expect(canonical(exportInfo(b.store, 'test.set'))).toBe(canonical(exportInfo(a.store, 'test.set')));
    const changed = file({ places: [place('p', { kind: 'unknown' }, { name: '改名' })] });
    expect(load(a.store, changed).ch[0]!.status).toBe('conflict');
    expect(load(a.store, changed).store.datasets.get('test.set')!.place.get('p')!.data.name).toBe('示例p');
    const c = load(a.store, { ...changed, revision: 3 });
    expect(load(c.store, { ...changed, revision: 2, places: [place('p', { kind: 'unknown' }, { name: '更旧' })] }).ch[0]!.status).toBe('older');
  });
  it('新版只改写到的内容：没写的说明、场次都保留；改时间整组替换', () => {
    const a = load(emptyInfo('demo'), v1), { end: _x, ...open } = session('s1', { kind: 'start_only', start: '13:00' });
    const { note: _n, ...bare } = place('p', { kind: 'unknown' }, { name: '新名' });
    const raw = file({ revision: 2, places: [bare], activities: [activity('a', { placeId: 'p', sessions: [open] })] });
    const b = load(a.store, validateExchange(raw, { ...ctx, known: knownIds(a.store.datasets.get('test.set')) }).file), d = b.store.datasets.get('test.set')!;
    expect(d.place.get('p')!.data).toMatchObject({ name: '新名', note: '原说明' });
    expect(d.activity.get('a')!.data.sessions).toEqual([open, session('s2', { start: '14:00', end: '15:00' })]);
    expect(undoInfo(b.store, { at: 0, datasetId: 'test.set', revision: 2, hash: '', title: '', added: 0, updated: 2, skipped: 0, failed: [], before: a.store.datasets.get('test.set')! }).datasets.get('test.set')).toEqual(a.store.datasets.get('test.set'));
  });
  it('只写入选中的，连同它引用的地点；导出再导入一致', () => {
    const f = file({ places: [place('p', { kind: 'unknown' }), place('q', { kind: 'unknown' })], activities: [activity('a', { placeId: 'p' }), activity('b')] });
    const r = applyInfo(emptyInfo('demo'), f, previewInfo(emptyInfo('demo'), f, ctx), new Set(['activity:a'])), d = r.store.datasets.get('test.set')!;
    expect([[...d.place.keys()], [...d.activity.keys()], r.skipped]).toEqual([['p'], ['a'], 2]);
    const out = exportInfo(r.store, 'test.set');
    expect(validateExchange(csvToExchange(exchangeToCsv(out)), ctx).file).toEqual(out);
  });
  it('备份文件带上资料，条目保留对应关系', () => {
    const e: Entry = { id: 'e1', eventId: 'demo', day: 1, code: '東A-01a', spot: null, name: '甲', author: '', links: [], items: [], images: [], budget: null, priority: 2, status: 'todo', tags: [], note: '', createdAt: 1, updatedAt: 1, ref: { dataset: 'test.set', type: 'activity', id: 'a', sessions: ['s1'] } };
    const zip = encodeBundle({ list: { format: 'cmmap.list', schema: 1, eventId: 'demo', exportedAt: 1, entries: [e] } as never, images: new Map(), info: [v1] });
    expect(decodeBundle(zip).list.entries[0]!.ref).toEqual(e.ref);
    expect(readExchangeZip(zip)).toEqual([v1]);
  });
});

describe('活动资料：地点', () => {
  const pc = { event: demo, venue, index, graph, pending: false, confirmed: [] as string[] };
  const code = demo.blocks.length ? index.scan('東A-01a')[0] : null;
  it('编号能定位；馆号对不上时必须先确认，编号改了确认就失效', () => {
    expect(code?.result.ok).toBe(true);
    const good = fixPlace(place('a', { kind: 'circle', code: '東A-01a' }), pc, 'd');
    expect(good.ok).toBe(true);
    const p = place('a', { kind: 'circle', code: '東A-01a', hallLabel: '西1' }), f = fixPlace(p, pc, 'd');
    expect([f.ok, f.ask, f.problem]).toEqual([false, true, 'hall']);
    const yes = { ...pc, confirmed: [confirmKey('d', p)] };
    expect(fixPlace(p, yes, 'd').ok).toBe(true);
    expect(fixPlace(place('a', { kind: 'circle', code: '東A-02a', hallLabel: '西1' }), yes, 'd').ok).toBe(false);
  });
  it('没有地图、未知编号、只有文字时说明原因，不猜位置', () => {
    expect(fixPlace(place('a', { kind: 'circle', code: '東A-01a' }), { ...pc, pending: true }, 'd').problem).toBe('pending');
    expect(fixPlace(place('a', { kind: 'circle', code: '東ん-99z' }), pc, 'd').problem).toBe('unknown-code');
    expect(fixPlace(place('a', { kind: 'unknown', raw: '入口附近' }), pc, 'd').at).toBeUndefined();
    expect(fixPlace(place('a', { kind: 'custom', level: '1F', at: [0, 0], mapVersion: '0' }), pc, 'd').problem).toBe('map-version');
  });
  it('Cosplay 区标在馆内；企业编号的 .0 去掉，社团的 ab 不动', () => {
    const f = fixPlace(place('a', { kind: 'zone', spaceId: 'e8' }), pc, 'd');
    expect([f.ok, f.cosplay, f.problem]).toEqual([true, true, undefined]);
    expect(fixPlace(place('a', { kind: 'zone', spaceId: 'rooftop' }), pc, 'd')).toMatchObject({ ok: true, cosplay: true, problem: 'no-route' });
    expect(cleanCode('1111.0')).toBe('1111');
    expect(cleanCode('東A-01ab')).toBe('東A-01ab');
  });
  it('只公布开始时间的场次，开始后不断言仍在场', () => {
    const { end: _e, ...open } = session('s1', { kind: 'start_only' });
    expect([phaseOf(open, D1, 10 * 3600), phaseOf(open, D1, 12 * 3600)]).toEqual(['later', 'unknown']);
    expect([phaseOf(session('s1'), D1, 11.5 * 3600), phaseOf(session('s1'), D1, 12 * 3600)]).toEqual(['now', 'ended']);
    expect(sessionPlan([open, session('s2', { state: 'cancelled' })], D1)).toMatchObject({ windows: [], open: [{ id: 's1' }] });
  });
});

describe('活动资料：普通表格', () => {
  const c = { event: demo, venue, index };
  const run = (text: string, more: Partial<InfoTableOptions> = {}) => { const rows = parseDelimited(text, ','); return tableToExchange(rows, c, { columns: guessColumns(rows[0]!), defaultDay: 1, unknownType: null, now: 1, ...more }); };
  const ok = (r: ReturnType<typeof run>) => { const v = validateExchange(r.file, { ...ctx, strict: true }); expect(v.rejected).toEqual([]); return v.file; };
  it('出演者、角色、时段写成活动；重复导入编号不变', () => {
    const t = `日期,摊号,类型,出演者,角色,时段,来源链接,核验状态\n${D1},東A-01a,摄影,示例甲,角色A,11:00-12:00 / 14:00,https://example.com/a,已确认\n${D1},東A-01a,摄影,示例乙,角色B,未公布,,已确认`;
    expect(isInfoTable(t)).toBe(true);
    const r = run(t), f = ok(r);
    expect(f.activities.map((a) => [a.name, a.confidence, a.sessions.map((x) => x.kind)])).toEqual([['示例甲（角色A）', 'confirmed', ['range', 'start_only']], ['示例乙（角色B）', 'unknown', ['unknown']]]);
    expect(r.issues.map((x) => x.line)).toEqual([3]);
    expect(run(t).file).toEqual(r.file);
  });
  it('一行写多天的摊位', () => {
    const f = ok(run('作品,Day1摊号,Day2摊号,Day3 企业摊号,CN,角色,时段\n作品甲,東A-01a,,1111,示例甲,角色A,13:00-14:00'));
    expect(f.places.map((p) => [p.dates[0], p.locator.code])).toEqual([[demo.days[0]!.date, '東A-01a'], [demo.days[2]!.date, index.resolve('企業1111').ok ? '企業-1111' : f.places[1]!.locator.code]]);
    expect(f.activities).toHaveLength(1);
    expect(f.activities[0]!.sessions[0]!.date).toBe(demo.days[2]!.date);
  });
  it('不认识的类型等用户决定；物料记下条件、价格与库存', () => {
    const t = `摊号,类型,物料名称,领取条件,价格,库存状态\n東A-01a,谜之物,X,,,\n東A-01a,物料,纸袋,购买 3000 円以上,0,售罄`, r = run(t), f = ok(r);
    expect(r.issues[0]).toMatchObject({ line: 2, dropped: true });
    expect(f.materials[0]!.offers[0]).toMatchObject({ method: 'gift_with_purchase', availability: 'sold_out', minSpend: { currency: 'JPY', amount: 3000 } });
    expect(run(t, { unknownType: 'material' }).file.materials).toHaveLength(2);
  });
  it('表格模板：企业、简介、打卡任务与 Coser 各归其位', () => {
    const r = run(doc('IMPORT.template.csv').replace(/^\ufeff/, '')), f = ok(r);
    expect(r.issues).toEqual([]);
    expect(f.places.map((p) => [p.name, p.organizer, p.summary, p.locator.code])).toEqual([['示例企业甲', '示例企业甲', '新作试玩与舞台', '企業-1111']]);
    expect(f.activities.map((a) => [a.name, a.kind, a.organizer, a.participants.map((p) => p.kind).join()])).toEqual([
      ['示例出演者甲（虚构角色A）', 'photo', '示例企业甲', 'official_coser'], ['示例出演者乙（虚构角色B）', 'photo', '示例企业甲', 'official_coser'], ['新作舞台', 'stage', '示例企业甲', 'performer'], ['三处打卡换徽章', 'task', '示例企业甲', ''],
    ]);
    expect(f.activities[3]).toMatchObject({ summary: '集齐三个印章', requirements: ['关注官方账号'], note: '每人每天一次\n物料：随机徽章' });
  });
  it('没有角色列时，写着 Coser 的仍记成 Coser；几个人的角色按顺序对应', () => {
    const cast = (t: string) => ok(run(t)).activities.map((a) => a.participants.map((p) => `${p.name}/${p.role ?? ''}/${p.kind}`).join(' ') + (a.note ? ` ${a.note}` : ''));
    expect(cast('摊号,类型,出演者,时段\n1111,官方Coser,甲,11:00-12:00\n1111,舞台,乙,13:00-13:30')).toEqual(['甲//official_coser', '乙//performer']);
    expect(cast('摊号,类型,出演者,角色,时段\n1111,摄影,甲、乙,A、B,11:00-12:00\n1111,摄影,丙、丁,C,11:00-12:00')).toEqual(['甲/A/guest_coser 乙/B/guest_coser', '丙//guest_coser 丁//guest_coser 角色：C']);
  });
  it('同一人的摄影与舞台分成两条，不会互相覆盖', () => {
    const f = ok(run('企业,企业摊号,类型,活动名称,出演者,角色,时段\n示例企业,1111,Coser,,甲,A,11:00-12:00\n示例企业,1111,舞台,新作舞台,甲,A,13:00-13:30\n示例企业,1111,Coser,,甲,A,14:00-15:00'));
    expect(f.activities.map((a) => [a.name, a.kind, a.sessions.length])).toEqual([['甲（A）', 'photo', 2], ['新作舞台', 'stage', 1]]);
  });
  it('原有的摊位清单不会被当成活动资料', () => {
    expect(isInfoTable('摊位,社团,作者,备注\n東A-01a,甲,乙,')).toBe(false);
  });
});

describe('示例展会的试用资料', () => {
  const demoFile = JSON.parse(fs.readFileSync(new URL('../../../docs/IMPORT.demo.json', import.meta.url), 'utf8')), at = { eventId: 'demo', timezone: demo.timezone, days: demo.days };
  it('严格检查也全部通过；BOM、公式、引号与换行经 CSV 往返不变；超过数量上限整份拒绝', () => {
    expect(validateExchange(demoFile, { ...at, strict: true })).toMatchObject({ rejected: [], issues: [] });
    const odd = structuredClone(demoFile); odd.places[0].name = '=HYPERLINK("https://example.com","点\n我")';
    const back = validateExchange(readExchangeText(`\ufeff${exchangeToCsv(odd, ',')}`), at);
    expect(back.rejected).toEqual([]);
    expect(back.file.places.find((p) => p.id === 'corp-1111')!.name).toBe(odd.places[0].name);
    const many = { ...demoFile, activities: Array.from({ length: 5001 }, (_, i) => ({ ...demoFile.activities[4], id: `a-${i}` })) };
    expect(() => validateExchange(many, at)).toThrow(/5000/);
  });
});
