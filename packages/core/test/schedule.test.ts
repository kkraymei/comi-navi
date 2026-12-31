import { describe, expect, it } from 'vitest';
import { applyInfo, COSER_SET, emptyInfo, parsePresence, parseTimes, presenceToExchange, previewInfo, validateExchange, type InfoStore, type PresenceOptions, type PresenceTime } from '../src/index.ts';
import { demo, index, venue } from './fixtures.ts';

const c = { event: demo, venue, index }, ctx = { eventId: 'demo', timezone: demo.timezone, days: demo.days };
const T = (t: PresenceTime) => (t.kind === 'range' ? `${t.start}-${t.end}` : t.kind === 'start_only' ? `${t.start}-` : '?') + (t.approx ? '~' : '');
const times = (s: string) => parseTimes(s).times.map(T).join(' ');
const rows = (s: string) => parsePresence(s, c).rows.map((r) => [r.name, r.role, r.work, r.days.join(), r.area?.label ?? '', r.times.map(T).join(' ')].join('|'));

describe('Coser 在场时间：时间写法', () => {
  it.each([
    ['11:00-13:00', '11:00-13:00'], ['11時〜13時半', '11:00-13:30'], ['11：00～13：00', '11:00-13:00'], ['午後1時〜3時', '13:00-15:00'], ['下午2点到4点半', '14:00-16:30'], ['11am-1pm', '11:00-13:00'], ['2-4pm', '14:00-16:00'], ['11-13時', '11:00-13:00'], ['1100-1300', '11:00-13:00'], ['11点半~1点', '11:30-13:00'], ['从11点到14点', '11:00-14:00'],
    ['11:00-12:00 / 14:00-15:00', '11:00-12:00 14:00-15:00'], ['10:30-15:00 (12:00-13:00 休憩)', '10:30-12:00 13:00-15:00'], ['10:00-16:00 午休12:00-12:30', '10:00-12:00 12:30-16:00'],
    ['13時頃から15時くらいまで', '13:00-15:00~'], ['11:00〜 15:00撤収', '11:00-15:00'], ['更衣 9:30 11:00-14:00', '11:00-14:00'], ['10:30入場 11:00~14:00', '11:00-14:00'],
  ])('%s', (s, want) => expect(times(s)).toBe(want));
  it('没有写结束时间就不补；只写结束时间、全天、未定都算未公布', () => {
    expect(['11:00〜', '12時から', '13:00', '13点左右'].map(times)).toEqual(['11:00-', '12:00-', '13:00-', '13:00-~']);
    expect(['15時まで', '終日', '午前中', '未定'].map(times)).toEqual(['?', '?', '?', '?']);
    expect(parseTimes('15時まで').times[0]!.note).toContain('15:00');
  });
  it('日期、摊位编号、人数不会当成时间', () => expect(['5月1日', '東A-01a', '企業1111', '限定20人', '2027-05-01'].map(times)).toEqual(['', '', '', '', '']));
});

describe('Coser 在场时间：整段行程', () => {
  it('一人多天，名字写在最上面', () => {
    expect(rows('星野ミオ@hoshino_mio\n1日目(5/1) 11:00〜13:00 東8 アリス（夢の国）\n2日目(5/2) 13:00-15:00 屋上展示場 魔女/ほうき物語')).toEqual(['星野ミオ|アリス|夢の国|1|東8|11:00-13:00', '星野ミオ|魔女|ほうき物語|2|屋上展示場|13:00-15:00']);
  });
  it('中文行程，含企业摊位与不参加的一天', () => {
    const r = parsePresence('【参加予定】\nCN：小满\nDay1 东8 10:30-12:00 cos 初音\nDay3 企業1111 14:00-15:30 角色：店员\nDay2 不参加', c).rows;
    expect(r.map((x) => [x.name, x.role, x.days[0], x.cancelled])).toEqual([['小满', '初音', 1, false], ['小满', '店员', 3, false], ['小满', '', 2, true]]);
  });
  it('多人列表共用日期与地点', () => {
    expect(rows('Day1\nコスプレエリア\nあおい 11:00-13:00 リン\nゆき 12:30〜 レイ\nみなと 未定')).toEqual(['あおい|リン||1|東8|11:00-13:00', 'ゆき|レイ||1|東8|12:30-', 'みなと|||1|東8|?']);
  });
  it('竖线分隔、饰、as 与 E8 的写法', () => {
    expect(rows('小夜 | 5月1日 | 东8 | 11:00-13:00 | 雪女 | 《雪国物语》\n阿澈 饰 骑士 5月2日 cos区 下午2点-4点\nRin as Alice Day1 E8 11am-1pm')).toEqual(['小夜|雪女|雪国物语|1|東8|11:00-13:00', '阿澈|骑士||2|東8|14:00-16:00', 'Rin|Alice||1|東8|11:00-13:00']);
  });
  it('名字标题只管到下一位：空行后自带名字的表格行、再后面没写名字的行', () => {
    const r = parsePresence('星野ミオ\n1日目 11:00-12:00 東8 アリス\n\n2日目 13:00-14:00 東8 魔女\n\n小夜 | Day1 | 东8 | 12:00-14:30 | 雪女\n5/1 东8 15:00から', c).rows;
    expect(r.map((x) => [x.name, x.role])).toEqual([['星野ミオ', 'アリス'], ['星野ミオ', '魔女'], ['小夜', '雪女'], ['', '']]);
  });
  it('没有用到的文字逐行列出，不悄悄丢掉', () => expect(parsePresence('大家好久不见\n星野ミオ 1日目 11:00-12:00 東8 アリス\n感谢大家支持', c).ignored.map((x) => x.line)).toEqual([1, 3]));
  it('叙述句不猜名字；不在会期内的日期给出提示', () => {
    expect(rows('2027/5/2(日) 東8ホールで13時半頃から16時まで撮影します！ #コスプレ')).toEqual(['|||2|東8|13:30-16:00~']);
    const r = parsePresence('5/9 11:00-12:00 ミカ 東8', c).rows[0]!;
    expect(r.days).toEqual([]);
    expect(r.warnings.join()).toContain('5/9');
  });
});

describe('Coser 在场时间：保存', () => {
  const add = (store: InfoStore, text: string, more: Partial<PresenceOptions> = {}) => {
    const f = presenceToExchange(parsePresence(text, c).rows, c, { origin: 'participant', now: 1, existing: store.datasets.get(COSER_SET), ...more }), v = validateExchange(f, { ...ctx, strict: true });
    expect(v.rejected).toEqual([]);
    const ch = previewInfo(store, v.file, ctx);
    expect(ch.filter((x) => x.status === 'conflict')).toEqual([]);
    return applyInfo(store, v.file, ch, new Set(ch.map((x) => `${x.type}:${x.id}`))).store;
  };
  const list = (s: InfoStore) => [...s.datasets.get(COSER_SET)!.activity.values()].map((x) => [x.data.name, x.data.confidence, x.data.sessions.map((y) => `${y.date.slice(8)} ${y.start ?? ''}-${y.end ?? ''} ${y.state}`).join('; ')]);
  const first = add(emptyInfo('demo'), '小满 Day1 东8 10:30-12:00');
  it('改时间还是同一个人，不会多出一条', () => {
    expect(list(add(first, '小满 Day1 东8 13:00-14:00'))).toEqual([['小满', 'confirmed', '01 13:00-14:00 active']]);
    expect(list(add(first, '小满 Day2 东8 13:00-14:00'))).toEqual([['小满', 'confirmed', '01 10:30-12:00 active; 02 13:00-14:00 active']]);
  });
  it('可以改为再加一场；少了的场次标为撤回', () => {
    const two = add(first, '小满 Day1 东8 14:00-15:00', { mode: 'append' });
    expect(list(two)[0]![2]).toBe('01 10:30-12:00 active; 01 14:00-15:00 active');
    expect(list(add(two, '小满 Day1 东8 11:00-12:00'))[0]![2]).toBe('01 11:00-12:00 active; 01 14:00-15:00 withdrawn');
  });
  it('没写地点的「不参加」取消当天各处的场次', () => expect(list(add(first, '小满 Day1 不参加'))).toEqual([['小满', 'confirmed', '01 10:30-12:00 cancelled']]));
  it('转述的只算待确认，自己录入的算未核实', () => {
    expect(list(add(emptyInfo('demo'), '小满 Day1 东8 11:00-', { origin: 'secondary' }))[0]![1]).toBe('tentative');
    expect(list(add(emptyInfo('demo'), '小满 Day1 东8 11:00-', { origin: 'user' }))[0]![1]).toBe('unknown');
  });
});
