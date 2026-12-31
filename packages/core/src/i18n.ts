/**
 * 界面语言。中文原文就是键，英文译文由各模块登记；缺译时显示原文，不会出现空白。
 *   tr('共 {0} 站', [n])   →   "{0} {0|stop|stops} in total"   →   "1 stop in total"
 */
export type Lang = 'zh' | 'en';
let lang: Lang = 'zh';
const english = new Map<string, string>();

export const getLang = (): Lang => lang;
export function setLang(l: Lang): void { lang = l; }
export function addEnglish(m: Record<string, string>): void { for (const [k, v] of Object.entries(m)) english.set(k, v); }
export const hasEnglish = (zh: string): boolean => english.has(zh);

export function tr(zh: string, args?: readonly unknown[]): string {
  const s = lang === 'en' ? english.get(zh) ?? zh : zh;
  return args ? s.replace(/\{(\d)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, k: string, one?: string, many?: string) => (one === undefined ? String(args[+k]) : Number(args[+k]) === 1 ? one : many!)) : s;
}

/** 系统语言列表里首个中文或英文决定界面语言；都没有时用英文 */
export function detectLang(langs: readonly string[]): Lang { return /^zh\b/i.test(langs.find((l) => /^(zh|en)\b/i.test(l)) ?? '') ? 'zh' : 'en'; }

// ── 数据包里的名称 ──
let names: Partial<Record<Lang, Record<string, string>>> = {};
/** 登记当前场馆包自带的译名 */
export function setNames(...list: (typeof names | undefined)[]): void { names = { zh: Object.assign({}, ...list.map((m) => m?.zh)), en: Object.assign({}, ...list.map((m) => m?.en)) }; }

/** 官方配置图上反复出现的说法。展会包保持官方原文，显示时按词替换 */
const TERMS: Record<Lang, [RegExp, string][]> = {
  zh: [[/企業ブースインフォメーション/g, '企业摊位咨询处'], [/インフォメーション/g, '咨询处'], [/サークル窓口/g, '社团窗口'], [/準備会販売/g, '准备会贩售'], [/救護室/g, '救护室'], [/ガールズエリア/g, '女性向区域'], [/ゆうパック/g, '邮局 Yu-Pack'], [/クロネコヤマト/g, '黑猫宅急便']],
  en: [
    [/企業ブースインフォメーション/g, 'Corporate booth information'], [/インフォメーション/g, 'Information'], [/サークル窓口/g, 'Circle desk'], [/準備会販売/g, 'Committee sales'], [/救護室/g, 'First aid'], [/ガールズエリア/g, 'Girls’ area'],
    [/佐川急便 发送/g, 'Sagawa Express shipping'], [/ゆうパック 发送/g, 'Yu-Pack shipping'], [/クロネコヤマト 发送/g, 'Yamato Transport shipping'], [/(\d+:\d+) 前后起/g, 'from about $1'],
    [/男厕/g, 'men’s toilet'], [/女厕/g, 'women’s toilet'], [/扶梯/g, 'Escalator'], [/楼梯/g, 'Stairs'], [/电梯/g, 'Elevator'], [/不设摊区域/g, 'No booths'], [/(\d)日目/g, 'Day $1'],
    [/[东東](?=\d)/g, 'East '], [/西(?=\d)/g, 'West '], [/南(?=\d)/g, 'South '], [/（/g, ' ('], [/）/g, ')'], [/，/g, ', '], [/・/g, ' / '],
  ],
};
/** 数据包里的名称 → 当前语言。没有译名的部分保留原文，与现场标识一致 */
export function tn(name: string): string {
  const own = names[lang]?.[name] ?? (lang === 'en' ? english.get(name) : undefined);
  if (own) return own;
  return TERMS[lang].reduce((s, [re, to]) => s.replace(re, to), name).replace(/ {2,}/g, ' ').trim();
}
/** 展会或场馆的名称 */
/** 目录里的数据包名称：还没载入的包没有译文表，用目录自带的英文名 */
export const packName = (p: { name: string; nameEn?: string }): string => (lang === 'en' && p.nameEn ? p.nameEn : tn(p.name));
export const localName = (n: { ja: string; zh?: string; en?: string }): string => n[lang] ?? n.ja;
