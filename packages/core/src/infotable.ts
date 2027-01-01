import { normalizeText, parseBooth } from './booth.ts';
import type { Confidence, ExchangeFile, InfoActivity, InfoMaterial, InfoOffer, InfoPlace, InfoSession, InfoSource, Locator, OfferMethod, Participant, RecordState } from './exchange.ts';
import { cleanCode, looseCode, textHash, type InfoDataset } from './info.ts';
import { parseDelimited } from './importer.ts';
import { tr } from './i18n.ts';
import { findArea, findDays, parseTimes, type PresenceTime, type ScheduleContext } from './schedule.ts';

/**
 * 普通表格 → 活动资料。列名认不出时由用户指定；一行可以同时写多天的摊位（Day2摊号、Day3企业摊号…）。
 * 认不出的内容保留在备注或问题行里，不会悄悄丢掉。
 */
export type InfoField = 'type' | 'id' | 'day' | 'place' | 'hall' | 'name' | 'work' | 'role' | 'person' | 'official' | 'time' | 'condition' | 'price' | 'currency' | 'stock' | 'status' | 'url' | 'note' | 'item' | 'company' | 'summary';
export const INFO_FIELDS: Record<InfoField, string> = {
  type: '类型', id: 'ID', day: '日期', place: '编号 / 区域', hall: '馆', name: '名称', company: '企业', summary: '简介', item: '物料名称', work: '作品', role: '角色', person: '出演者', official: '官方身份', time: '时段', condition: '领取条件', price: '价格', currency: '币种', stock: '库存状态', status: '核验状态', url: '来源链接', note: '备注',
};
const HEADS: [InfoField, RegExp][] = [
  ['id', /^(id|编号id|唯一编号|管理番号)$/i],
  ['type', /^(类型|类别|種別|種類|分类|type|kind)$/i],
  ['stock', /库存|在庫|availability|stock/i],
  ['status', /状态|状況|核验|确认|確認|status|confidence/i],
  ['url', /来源|出处|出典|链接|リンク|url|link|source|公告/i],
  ['summary', /简介|概要|紹介|介绍|summary/i],
  ['time', /时间|時間|时段|時刻|スケジュール|time|session|schedule/i],
  ['hall', /^(馆|館|展馆|企业馆|企業館|ホール|hall)$/i],
  ['place', /摊号|摊位|展位|编号|スペース|配置|ブース|booth|space|区域|地点|場所|エリア|place|area|location/i],
  ['day', /^(日期|日|天|参加日|開催日|date|day)$/i],
  ['official', /官方身份|身份|公式|official/i],
  ['person', /出演|coser|コスプレイヤー|レイヤー|嘉宾|ゲスト|艺名|performer|cast|guest/i],
  ['role', /角色|キャラ|character|role/i],
  ['item', /物料|商品|特典|グッズ|无料|無料配布|item|goods|merch/i],
  ['condition', /条件|领取|入手|condition|requirement/i],
  ['currency', /币种|货币|通貨|currency/i],
  ['price', /价格|金额|価格|値段|price/i],
  ['work', /作品|原作|ジャンル|ip$|work|series/i],
  ['company', /^(?:出展|参展)?(?:企业|企業|公司|厂商|メーカー|主办|主催|company|organi[sz]er|exhibitor)(?:名称|名|方|社)?$/i],
  ['name', /名称|名字|名前|社团|サークル|企业|企業|摊主|活动|イベント|name|title|circle/i],
  ['note', /备注|備考|メモ|说明|note|memo|remark/i],
];
export interface InfoColumn { index: number; header: string; field: InfoField | null; /** 列名里写明了第几天 */ day: number | null; /** 企业摊位的列 */ corporate: boolean }
export function guessColumns(head: readonly string[]): InfoColumn[] {
  return head.map((h, index) => {
    const t = normalizeText(h).trim(), m = /^(?:day\s*([1-9])|第\s*([1-9])\s*[天日]|([1-9])\s*日目)\s*[-_:：]?\s*(?=.)/i.exec(t), body = m ? t.slice(m[0].length) : t;
    const own = body.replace(/[(（][^)）]*[)）]/g, '').trim();
    return { index, header: h, day: m ? Number(m[1] ?? m[2] ?? m[3]) : null, corporate: /企业|企業|corporate/i.test(body), field: HEADS.find(([, re]) => re.test(own))?.[0] ?? null };
  });
}
/** 像活动资料的表格：有出演者、角色、时段、领取条件或类型列，而不只是摊位清单 */
export function isInfoTable(text: string): boolean {
  const first = text.replace(/^\ufeff/, '').split(/\r?\n/, 1)[0] ?? '', sep = first.includes('\t') ? '\t' : ',';
  if (!first.includes(sep) || /^"?Header"?,/i.test(first)) return false;
  const cols = guessColumns(parseDelimited(first, sep)[0] ?? []), has = (f: InfoField) => cols.some((c) => c.field === f);
  return (has('place') || has('type')) && (has('person') || has('role') || has('time') || has('type') || has('condition'));
}
/** 用来记住列对应关系：同样的表头下次直接沿用 */
export const headSignature = (head: readonly string[]): string => textHash(head.map((h) => normalizeText(h).trim()).join('|'));

export type RowKind = 'place' | 'activity' | 'material';
export interface InfoTableOptions { columns: readonly InfoColumn[]; defaultDay: number | null; /** 类型写法认不出的行按什么处理；null 则列为待处理 */ unknownType: RowKind | null; existing?: InfoDataset | undefined; now?: number; datasetId?: string }
export interface InfoTableResult { file: ExchangeFile; issues: { line: number; raw: string[]; message: string; dropped: boolean }[] }

const KINDS: [RegExp, RowKind, string][] = [
  [/^(摊位|展位|地点|社团|企业|place|booth|circle|サークル|ブース)$/i, 'place', ''], [/打卡|任务|任務|集章|盖章|スタンプ|ミッション|task|mission|check-?in/i, 'activity', 'task'], [/摄影|撮影|photo|coser|コスプレ|cos/i, 'activity', 'photo'], [/舞台|ステージ|stage/i, 'activity', 'stage'], [/签名|签售|サイン|sign/i, 'activity', 'signing'], [/见面|握手|meet/i, 'activity', 'meet'],
  [/整理券|ticket/i, 'activity', 'ticket'], [/试玩|体験|demo/i, 'activity', 'demo'], [/游戏|ゲーム|game/i, 'activity', 'game'], [/^(活动|イベント|activity|event)$/i, 'activity', 'other'],
  [/无料|無料|免费|freebie|free/i, 'material', 'freebie'], [/特典|赠品|おまけ|bonus/i, 'material', 'bonus'], [/数字|电子|デジタル|digital/i, 'material', 'digital'], [/物料|商品|グッズ|新刊|merch|goods|material/i, 'material', 'merchandise'], [/配布|派发|distribution/i, 'activity', 'distribution'],
];
const confidenceOf = (s: string): Confidence => (/未确认|未確認|未核|unknown/i.test(s) ? 'unknown' : /待|暂定|暫定|予定|未定|tentative/i.test(s) ? 'tentative' : /确认|確認|確定|确定|confirmed|公布/i.test(s) ? 'confirmed' : 'unknown');
const stateOf = (s: string): RecordState => (/取消|中止|cancel/i.test(s) ? 'cancelled' : /撤回|withdrawn/i.test(s) ? 'withdrawn' : 'active');
const COS = /cos(?:er|play)?(?![a-z])|コスプレ|レイヤー/i;
const CURRENCY: [RegExp, string][] = [[/^[A-Z]{3}$/, ''], [/日元|円|¥|yen/i, 'JPY'], [/人民币|元|rmb/i, 'CNY'], [/美元|\$|usd/i, 'USD']];
const currencyOf = (s: string): string | null => { const t = s.trim(); for (const [re, c] of CURRENCY) if (re.test(t)) return c || t; return null; };
const moneyIn = (s: string): number | null => { const m = /(\d[\d,]*(?:\.\d+)?)/.exec(normalizeText(s)); return m ? Number(m[1]!.replace(/,/g, '')) : null; };
function methodOf(cond: string, price: number | null, free: boolean): OfferMethod {
  if (/抽选|抽選|抽奖|raffle|lottery/i.test(cond)) return 'raffle';
  if (/整理券|ticket/i.test(cond)) return 'ticket';
  if (/预约|予約|reserv/i.test(cond)) return 'reservation';
  if (/打卡|关注|フォロー|任务|ポスト|转发|follow|task/i.test(cond)) return 'task';
  if (/消费|满\s*\d|購入|购买|以上|purchase/i.test(cond)) return 'gift_with_purchase';
  return free ? 'free' : price ? 'purchase' : 'unknown';
}

export function tableToExchange(rows: readonly string[][], c: ScheduleContext, o: InfoTableOptions): InfoTableResult {
  const stamp = new Date(o.now ?? Date.now()).toISOString(), issues: InfoTableResult['issues'] = [];
  const sources = new Map<string, InfoSource>(), places = new Map<string, InfoPlace>(), acts = new Map<string, InfoActivity>(), mats = new Map<string, InfoMaterial>();
  const codes = o.columns.filter((x) => x.field === 'place'), corp = codes.filter((x) => x.corporate);
  rows.slice(1).forEach((r, i) => {
    if (!r.some((x) => x.trim())) return;
    const line = i + 2, say = (message: string, dropped = false) => issues.push({ line, raw: [...r], message, dropped });
    if (r.length > rows[0]!.length) say(tr('这一行比表头多出 {0} 格', [r.length - rows[0]!.length]));
    let made = 0, idUsed = 0;
    /** 没写第几天的列：只有一个摊位列时属于它；有多天时，时段、角色这些属于企业摊位那天 */
    const cols = (f: InfoField, g: InfoColumn | null) => o.columns.filter((x) => x.field === f && (x.day === null ? !g || codes.length < 2 || corp.length !== 1 || g === corp[0] || f === 'name' || f === 'company' || f === 'person' || f === 'note' || f === 'id' || f === 'type' : !g || x.day === g.day));
    for (const g of codes.length ? codes : [null]) {
      const get = (f: InfoField) => cols(f, g).map((x) => (r[x.index] ?? '').trim()).filter(Boolean).join(' / ');
      const code = g ? cleanCode(r[g.index] ?? '') : '';
      if (g && !code && codes.length > 1) continue;
      const main = codes.length < 2 || g === corp[0] || (!corp.length && g === codes[0]);
      const dayText = get('day'), said = g?.day ? { days: [g.day], off: [] } : dayText ? findDays(dayText, c.event) : { days: [], off: [] };
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(dayText) ? c.event.days.find((d) => d.date === dayText)?.id : /^[1-9]$/.test(dayText) ? Number(dayText) : undefined;
      const days = iso ? [iso] : said.days.length ? said.days : o.defaultDay && !dayText ? [o.defaultDay] : [], dates = days.flatMap((d) => c.event.days.find((x) => x.id === d)?.date ?? []);
      if (!dates.length) { say(dayText ? tr('{0} 不是这场展会的日期', [dayText]) : tr('没有写日期'), true); continue; }
      const status = get('status'), state = stateOf(status);
      const urls = [...new Set([...get('url').matchAll(/https?:\/\/[^\s、，)）|]+/g)].map((m) => m[0]))], sourceIds: string[] = [];
      for (const url of urls) {
        const id = `src-${textHash(url)}`, head = cols('url', g).map((x) => x.header).join();
        if (!sources.has(id)) sources.set(id, o.existing?.source.get(id)?.data ?? { id, title: url.replace(/^https?:\/\//, '').slice(0, 200), url, kind: /官方|公式|official/i.test(head) ? 'official' : /本人|participant/i.test(head) ? 'participant' : 'other', retrievedAt: stamp });
        sourceIds.push(id);
      }
      let confidence = status ? confidenceOf(status) : 'unknown';
      if (confidence === 'confirmed' && !sourceIds.length) { confidence = 'unknown'; say(tr('写着已确认，但没有来源链接，记为未核实')); }
      const common = { confidence, state: 'active' as RecordState, sourceIds };

      // 地点
      const hall = get('hall'), person = get('person'), role = get('role'), name = get('name'), company = get('company'), brief = get('summary').slice(0, 300), work = get('work').split(/\s*[/／、,;；]\s*/).filter(Boolean).slice(0, 30);
      let locator: Locator, label = code;
      const bare = /^\d{3,4}$/.test(code), inHall = c.event.numbering.halls && code ? [c.index.resolve(code), c.index.resolve(`${hall}${code}`)].find((x) => x.ok) : undefined;
      const booth = inHall ?? (code && (bare || parseBooth(code, c.event.numbering)) ? c.index.resolve(bare ? `企業${code}` : code) : null);
      if (booth?.ok) { locator = { kind: booth.value.booth.kind, code: booth.value.code }; label = booth.value.code; }
      else if (code && parseBooth(code, c.event.numbering)) { const p = parseBooth(code, c.event.numbering)!; locator = { kind: p.kind, code: looseCode(code, c.event) ?? code }; label = locator.code!; }
      else {
        const own = code ? findArea(code, c).area : null, area = own ?? (hall ? findArea(hall, c).area : null);
        locator = area?.locator ?? { kind: 'unknown', ...(code ? { raw: code.slice(0, 200) } : {}) };
        label = area?.label ?? code;
        if (code && !own && area) { if (area.locator.kind === 'zone') locator = { ...locator, raw: code.slice(0, 200) }; say(tr('认不出编号「{0}」，按所在的馆标出', [code.slice(0, 40)])); }
        if (code && !area) say(tr('认不出地点「{0}」，保留原文、不标位置', [code.slice(0, 40)]));
      }
      if (hall && (locator.kind === 'circle' || locator.kind === 'corporate')) locator.hallLabel = hall.slice(0, 200);
      const local = c.event.currency ?? 'JPY';
      const typeText = get('type'), found = typeText ? KINDS.find(([re]) => re.test(typeText)) : undefined;
      if (typeText && !found && !o.unknownType) { say(tr('不认识的类型「{0}」', [typeText.slice(0, 40)]), true); continue; }
      const timeText = main ? get('time') : '', times = timeText ? parseTimes(timeText) : null, cond = main ? get('condition') : '', priceText = main ? get('price') : '', item = main ? get('item') : '', stock = main ? get('stock') : '';
      const kind: RowKind = !main ? 'place' : found?.[1] ?? (typeText ? o.unknownType! : person && (role || timeText || g?.corporate) ? 'activity' : timeText ? 'activity' : item || cond || priceText || stock ? 'material' : role ? 'activity' : 'place');
      if (timeText && !times!.times.length) say(tr('没有认出时间「{0}」，记为时间未公布', [timeText.slice(0, 40)]));
      const given = get('id').replace(/[^A-Za-z0-9_.:-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 80), who = name || person || company || label;
      if (!who) { say(tr('没有编号，也没有名称'), true); continue; }
      const titled = !!name && cols('name', g).some((x) => /活动|イベント|标题|event|title/i.test(x.header)), host = company || (!titled && name && person && name !== person ? name : '');
      const same = locator.kind === 'circle' ? `|${who}` : '';
      const hasPlace = locator.kind !== 'unknown' || !!locator.raw, pid = kind === 'place' && given ? (idUsed++ ? `${given}-${idUsed}` : given) : `p-${textHash(`${dates[0]}|${locator.code ?? locator.spaceId ?? locator.zoneId ?? locator.raw ?? ''}${same}`)}`;
      if (hasPlace || kind === 'place') {
        const old = places.get(pid), text = kind === 'place' ? get('note') : '';
        places.set(pid, { id: pid, name: (locator.kind === 'corporate' ? company || (titled ? label : name || label) : who).slice(0, 200), ...common, ...(old ? { sourceIds: [...new Set([...old.sourceIds, ...sourceIds])] } : {}), state: kind === 'place' ? state : 'active', locator, dates: [...new Set([...(old?.dates ?? []), ...dates])].sort(), ...(host ? { organizer: host.slice(0, 200) } : old?.organizer ? { organizer: old.organizer } : {}), ...(kind === 'place' && brief ? { summary: brief } : old?.summary ? { summary: old.summary } : {}), ...(work.length ? { works: [...new Set([...(old?.works ?? []), ...work])].slice(0, 30) } : old?.works ? { works: old.works } : {}), ...(text ? { note: text.slice(0, 4000) } : {}) });
      }
      made++;
      const people = person ? person.split(/\s*[、,;；&＆]\s*/).filter(Boolean).slice(0, 50) : [], roles = role.split(/\s*[、,;；&＆]\s*/).filter(Boolean), paired = people.length < 2 || roles.length === people.length;
      const note = [get('note'), role && !paired ? tr('角色：{0}', [role]) : '', kind === 'activity' && item ? tr('物料：{0}', [item]) : ''].filter(Boolean).join('\n'), extra = { ...(company && kind !== 'place' ? { organizer: company.slice(0, 200) } : {}), ...(brief ? { summary: brief } : {}), ...(note ? { note: note.slice(0, 4000) } : {}), ...(work.length ? { works: work } : {}) };
      const session = (t: PresenceTime, date: string, id: string): InfoSession => ({ id, date, kind: t.kind, ...(t.start ? { start: t.start } : {}), ...(t.end ? { end: t.end } : {}), confidence: t.approx && confidence === 'confirmed' ? 'tentative' : confidence, state, sourceIds, ...(t.note ? { note: t.note } : {}) });
      const make = (n: (d: string) => number): InfoSession[] => dates.flatMap((date) => (times?.times.length ? times.times : [{ kind: 'unknown' as const }]).map((t, k) => session(t, date, `${date}-${n(date) + k + 1}`)));
      if (times?.warnings.length) times.warnings.forEach((w) => say(w));
      if (kind === 'activity') {
        const base = `${hasPlace ? pid : ''}|${person || name}|${person ? '' : work.join()}`, now = found?.[2] ?? '';
        // 同一人既有摄影又有舞台时分成两条；以前导入过的沿用原来的 id，免得多出一条
        let id = given || `a-${textHash(base)}`;
        if (!given && ((titled && person && now && now !== 'photo' && o.existing?.activity.get(id)?.data.kind !== now) || (now && acts.has(id) && acts.get(id)!.kind !== now))) id = `a-${textHash(`${base}|${now}|${name}`)}`;
        const old = acts.get(id), all = make((d) => old?.sessions.filter((x) => x.date === d).length ?? 0);
        const status2 = get('official'), coser = cols('person', g).some((x) => /cos|レイヤー|艺名/i.test(x.header)) || !!role || COS.test(`${typeText} ${status2} ${name}`) || (found?.[2] === 'photo' && !!person);
        const pk: Participant['kind'] = !coser ? 'performer' : /官方|公式|official|^(是|yes|true|1|○|✓)$/i.test(status2) || /官方|公式|official/i.test(typeText) ? 'official_coser' : /嘉宾|ゲスト|guest/i.test(status2) ? 'guest_coser' : locator.kind === 'corporate' ? 'guest_coser' : 'community_coser';
        const cast = people.map((n, k, l): Participant => { const r = l.length === 1 ? role : paired ? roles[k] : ''; return { name: n.slice(0, 200), kind: pk, sourceIds, ...(r ? { role: r.slice(0, 200) } : {}) }; });
        const fresh = all.filter((x) => !old?.sessions.some((y) => y.date === x.date && y.start === x.start && y.end === x.end));
        acts.set(id, {
          id, name: (titled && found?.[2] !== 'photo' ? name : person && role ? `${person}（${role}）` : name && person ? `${name}：${person}` : who).slice(0, 200), ...common, state, kind: (found?.[2] || (coser ? 'photo' : 'other')) as InfoActivity['kind'], ...(hasPlace ? { placeId: pid } : {}),
          participants: old ? [...old.participants, ...cast.filter((x) => !old.participants.some((y) => y.name === x.name))] : cast, sessions: [...(old?.sessions ?? []), ...fresh], visitRule: 'any_one', ...(cond ? { requirements: [cond.slice(0, 4000)] } : {}), ...extra,
        });
      } else if (kind === 'material') {
        const free = /无料|無料|免费|free|^0$/i.test(priceText), amount = free ? 0 : moneyIn(priceText), cur = currencyOf(get('currency')) ?? currencyOf(priceText.replace(/[¥￥]/g, '')) ?? local, spend = /满\s*[¥￥]?\s*([\d,]+)|([\d,]+)\s*(?:円|日元|元)\s*(?:\(税込\))?\s*以上/.exec(normalizeText(cond));
        if (priceText && amount === null) say(tr('没有认出价格「{0}」', [priceText.slice(0, 40)]));
        if (!hasPlace) { say(tr('物料没有写在哪里领取'), true); made--; continue; }
        const title = item || name || who, id = given || `m-${textHash(`${pid}|${title}`)}`, old = mats.get(id), oid = `o-${textHash(`${pid}|${cond}`)}`;
        const offer: InfoOffer = {
          id: oid, placeId: pid, method: methodOf(cond, amount, free), ...(cond ? { conditions: [cond.slice(0, 4000)] } : {}), ...(amount !== null ? { price: { currency: cur, amount } } : {}), ...(spend ? { minSpend: { currency: local, amount: Number((spend[1] ?? spend[2])!.replace(/,/g, '')) } } : {}),
          availability: /售罄|完売|sold/i.test(stock) ? 'sold_out' : /结束|終了|ended/i.test(stock) ? 'ended' : /有货|販売中|在庫あり|available/i.test(stock) ? 'available' : /公布|告知|announced/i.test(stock) ? 'announced' : 'unknown', confidence, state, sourceIds, ...(times?.times.length ? { sessions: make(() => 0) } : {}),
        };
        if (offer.method === 'free' && offer.price?.amount) delete offer.price;
        mats.set(id, { id, name: title.slice(0, 200), ...common, state, kind: (found?.[2] || (free ? 'freebie' : 'merchandise')) as InfoMaterial['kind'], offers: [...(old?.offers.filter((x) => x.id !== oid) ?? []), offer], ...extra });
      }
    }
    if (!made && !issues.some((x) => x.line === line && x.dropped)) say(tr('没有编号，也没有名称'), true);
  });
  return {
    file: { format: 'cmmap.import', schema: 1, eventId: c.event.id, timezone: c.event.timezone, datasetId: o.datasetId ?? 'user.table', revision: (o.existing?.revision ?? 0) + 1, generatedAt: stamp, sources: [...sources.values()], places: [...places.values()], activities: [...acts.values()], materials: [...mats.values()] },
    issues,
  };
}
/** 有问题的行原样写回 CSV，末尾加上原因 */
export function issuesToCsv(head: readonly string[], issues: InfoTableResult['issues']): string {
  const q = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return `\ufeff${[[tr('行号'), ...head, tr('问题')], ...issues.map((x) => [String(x.line), ...head.map((_, i) => x.raw[i] ?? ''), x.message])].map((r) => r.map(q).join(',')).join('\r\n')}\r\n`;
}
