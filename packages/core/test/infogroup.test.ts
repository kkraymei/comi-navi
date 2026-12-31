import { describe, expect, it } from 'vitest';
import { castRows, groupInfo, sectionOf, sessionText, shortName, type GroupItem, type InfoActivity, type InfoMaterial, type InfoPlace, type InfoSession, type Participant } from '../src/index.ts';

const D = '2027-05-01', base = { confidence: 'confirmed' as const, state: 'active' as const, sourceIds: ['s'] };
const booth = (id: string, name: string, code: string, more: Partial<InfoPlace> = {}): InfoPlace => ({ id, name, ...base, locator: { kind: 'corporate', code }, dates: [D], ...more });
const at = (id: string, start?: string, end?: string, more: Partial<InfoSession> = {}): InfoSession => ({ id, date: D, kind: start ? (end ? 'range' : 'start_only') : 'unknown', ...(start ? { start } : {}), ...(end ? { end } : {}), ...base, ...more });
const who = (name: string, role?: string, more: Partial<Participant> = {}): Participant => ({ name, kind: 'official_coser', sourceIds: ['s'], ...(role ? { role } : {}), ...more });
const act = (name: string, place: InfoPlace | null, more: Partial<InfoActivity> = {}): GroupItem => { const data: InfoActivity = { id: name, name, kind: 'photo', ...base, participants: [], sessions: [at('a', '11:00', '12:00')], visitRule: 'any_one', ...more }; return { type: 'activity', name, data, place, fix: null, sessions: data.sessions }; };
const spot = (p: InfoPlace): GroupItem => ({ type: 'place', name: p.name, data: p, place: p, fix: null, sessions: [] });
const names = (l: GroupItem[]) => groupInfo(l, '未注明').map((g) => [g.name, g.items.length]);
const cast = (l: GroupItem[]) => castRows(l, D).map((r) => `${r.name}/${r.role} ${r.sessions.map(sessionText).join(' ')}${r.vague ? ' ?' : ''}${r.notes.length ? ` [${r.notes.join()}]` : ''}`);

describe('活动资料：按企业归类', () => {
  const a = booth('a', '甲社', '企業-1111', { organizer: '株式会社甲社', summary: '简介' }), a2 = booth('a2', '甲社 摄影区', '企業-1111'), b = booth('b', '乙社', '1112.0'), c = booth('c', '甲社二号摊', '企業-1200', { organizer: '甲社' });
  it('同一摊位的几条地点、同一家的几个摊位并成一家；写法不同也认得', () => {
    expect(names([spot(a), act('摄影', a2), act('舞台', c, { kind: 'stage' }), act('乙的', b)])).toEqual([['株式会社甲社', 3], ['乙社', 1]]);
    const g = groupInfo([act('舞台', c, { kind: 'stage' }), spot(a)], '')[0]!;
    expect([g.codes, g.summary]).toEqual([['企業-1200', '企業-1111'], '简介']);
  });
  it('没写企业时用摊位名；摊位名只是编号的，用别处写的名字', () => {
    expect(names([spot(booth('x', '企業-1300', '企業-1300')), act('丁', booth('y', '丁社', '企業-1300'))])).toEqual([['丁社', 2]]);
    expect(names([act('线上', null, { organizer: '甲社', kind: 'other' }), spot(a)])).toEqual([['甲社', 2]]);
    expect(names([act('无处', null, { kind: 'other' })])).toEqual([['未注明', 1]]);
  });
  it('一个摊位有两家时分开；社团不当成企业', () => {
    const e = booth('e', '共同摊位', '企業-1400');
    expect(names([act('一', e, { organizer: '戊社' }), act('二', e, { organizer: '己社' })]).map((x) => x[1])).toEqual([1, 1]);
    const circle: InfoPlace = { ...a, id: 'z', name: '社团', locator: { kind: 'circle', code: '東ア-14a' } };
    expect(groupInfo([spot(circle), spot(b)], '').map((g) => [g.name, g.company])).toEqual([['乙社', true], ['社团', false]]);
  });
  it('舞台、打卡任务、Coser 与物料分开；旧资料按名称认', () => {
    const k = (name: string, more: Partial<InfoActivity>) => sectionOf(act(name, a, more));
    expect([k('新作', { kind: 'stage', participants: [who('甲')] }), k('换徽章', { kind: 'task' }), k('三处打卡', { kind: 'other' }), k('整理券', { kind: 'ticket' }), k('甲｜甲社', { kind: 'other', participants: [who('甲')] }), k('官方 Coser 在场', { kind: 'other' }), k('签名会', { kind: 'signing', participants: [who('甲')] })]).toEqual(['stage', 'task', 'task', 'task', 'coser', 'coser', 'event']);
    const m = (method: string): GroupItem => { const o = { id: 'o', method, availability: 'announced', ...base }, data = { id: 'm', name: 'm', kind: 'bonus', ...base, offers: [o] } as unknown as InfoMaterial; return { type: 'material', name: 'm', data, offer: data.offers[0]!, place: a, fix: null, sessions: [] }; };
    expect([sectionOf(m('task')), sectionOf(m('purchase'))]).toEqual(['task', 'goods']);
  });
  it('名称里重复的企业名省去；一个摊位多部作品时保留', () => {
    const g = { name: '甲社 作品一', works: ['作品一'], company: true };
    expect([shortName('某人｜甲社 作品一', g), shortName('作品一｜集体舞台', g), shortName('甲社', g), shortName('作品一｜集体舞台', { ...g, works: ['作品一', '作品二'] })]).toEqual(['某人', '集体舞台', '甲社', '作品一｜集体舞台']);
  });
});

describe('活动资料：Coser 合成一人一行', () => {
  const a = booth('a', '甲社', '企業-1111');
  it('同一人的舞台、摄影、签名合在一起，按时间排', () => {
    expect(cast([act('签名', a, { kind: 'distribution', participants: [who('甲', 'A')], sessions: [at('s', '13:20', '13:35')] }), act('摄影', a, { participants: [who('甲', 'A')], sessions: [at('s', '13:15', '13:20')] }), act('舞台', a, { kind: 'stage', participants: [who('甲')], sessions: [at('s', '13:00', '13:15')] }), act('乙', a, { participants: [who('乙', 'B')] })])).toEqual(['乙/B 11:00–12:00', '甲/A 13:00–13:15 13:15–13:20 13:20–13:35']);
  });
  it('只显示本人出场的场次；没写明的注明；时间只写在备注里的显示原话', () => {
    const two = [at('am', '11:00', '12:00'), at('pm', '14:00', '15:00')];
    expect(cast([act('摄影会', a, { participants: [who('甲', 'A'), who('乙', 'B', { sessionIds: ['pm'] })], sessions: two })])).toEqual(['甲/A 11:00–12:00 14:00–15:00 ?', '乙/B 14:00–15:00']);
    expect(cast([act('丙', a, { kind: 'other', participants: [who('丙')], sessions: [at('u', undefined, undefined, { note: '约14:00–16:00' })] }), act('丁', a, { participants: [who('丁')], sessions: [at('u', undefined, undefined, { note: '未公布' })] })])).toEqual(['丁/ 时间未公布', '丙/ 时间未公布 [约14:00–16:00]']);
  });
  it('摄影会里写成一般演出者的也算；主持、舞台演出者不算；取消的场次不混进来', () => {
    const p = (kind: Participant['kind']) => who('甲', undefined, { kind });
    expect([cast([act('摄影', a, { participants: [p('performer')] })]).length, cast([act('摄影', a, { participants: [p('speaker')] })]).length, cast([act('新作', a, { kind: 'stage', participants: [p('performer')] })]).length]).toEqual([1, 0, 0]);
    const off = { ...act('旧', a, { participants: [who('甲')], sessions: [at('x', '15:00', '16:00')] }), off: '已取消' };
    expect(cast([off, act('新', a, { participants: [who('甲')] })])).toEqual(['甲/ 11:00–12:00']);
    expect(castRows([off], D)[0]!.off).toBe('已取消');
  });
});
