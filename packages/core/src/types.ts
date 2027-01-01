import type { Format } from './format.ts';

/** 场馆局部坐标：米。x 向官方配置图的右侧，y 向官方配置图的上方。 */
export type Vec2 = [number, number];
export type LevelId = string;

export interface LocalizedName {
  ja: string;
  zh?: string;
  en?: string;
}

export interface SourceRef {
  title: string;
  url?: string;
  license?: string;
  retrieved?: string;
  sha256?: string;
}

// ───────────────────────── 场馆包 ─────────────────────────

export interface GeoRef {
  /** 局部原点的 WGS84 坐标 [经度, 纬度] */
  origin: Vec2;
  /** 局部 +y 轴相对真北顺时针的角度 */
  bearing: number;
}

export interface Level {
  id: LevelId;
  name: string;
  ordinal: number;
  /** 地面标高（米），用于 3D 叠层与路线抬升 */
  elevation: number;
}

export type SpaceKind = 'hall' | 'corridor' | 'plaza' | 'room' | 'unavailable';

export interface Space {
  id: string;
  name: string;
  area?: string;
  kind: SpaceKind;
  level: LevelId;
  polygon: Vec2[];
  /** 3D 显示高度（米） */
  height?: number;
}

export type PoiKind =
  | 'toilet' | 'toilet-m' | 'toilet-f' | 'info' | 'aid' | 'store' | 'atm' | 'food' | 'elevator'
  | 'escalator' | 'stairs' | 'station' | 'parking' | 'bus' | 'entrance' | 'exit' | 'shipping' | 'sales' | 'meet' | 'locker';

export interface Poi {
  id: string;
  kind: PoiKind;
  level: LevelId;
  at: Vec2;
  name: string;
  note?: string;
  /** 公交站停靠的线路编号 */
  lines?: string[];
}

export type EdgeKind =
  | 'aisle' | 'corridor' | 'door' | 'outdoor' | 'crossing' | 'stairs' | 'escalator' | 'elevator' | 'ramp';

export const EDGE_KINDS: readonly EdgeKind[] = [
  'aisle', 'corridor', 'door', 'outdoor', 'crossing', 'stairs', 'escalator', 'elevator', 'ramp',
];

/** 通行网络。节点与边使用紧凑元组，减小数据包体积。 */
export interface NetworkData {
  levels: LevelId[];
  /** [x, y, levelIndex] */
  nodes: [number, number, number][];
  /** [from, to, kindIndex(EDGE_KINDS), flags]；flags 1 = 仅允许 from→to */
  edges: [number, number, number, number][];
  /** 与其它网络拼接的命名节点：portalId → 节点序号 */
  portals: Record<string, number>;
  /** 边 → 条件 id：条件未启用时该边不可通行 */
  conditions?: Record<string, string>;
  /** 边 → 名称，用于语音/文字指引 */
  names?: Record<string, string>;
}

export const EDGE_ONEWAY = 1;

/** 需要用户确认或受时间限制的通行条件，例如「西→东 室外人行横道」。 */
export interface AccessCondition {
  id: string;
  label: string;
  note?: string;
  defaultEnabled: boolean;
  /** 每日开放时段 [HH:MM, HH:MM]；缺省为全天 */
  hours?: [string, string];
}

export interface BasemapFeature {
  kind: 'land' | 'building' | 'water' | 'park' | 'plaza' | 'road' | 'path' | 'rail' | 'parking';
  /** 面要素为闭合环（不重复首点），线要素为折线 */
  points: Vec2[];
  name?: string;
  height?: number;
  minHeight?: number;
  width?: number;
  /** 地下线路，画成虚线 */
  underground?: true;
}

export type ModelMaterial = 'metal' | 'glass' | 'roof' | 'wall' | 'deck' | 'column';
/** 场馆外形的一个部件。各楼层的地面与馆墙由 spaces 生成，这里只写它们表达不了的部分。 */
export interface ModelPart {
  /** 所属楼层：查看更低的楼层时虚化 */
  level: LevelId;
  /** 盖在该楼层上方：查看该楼层时也虚化，才看得到馆内 */
  roof?: true;
  /** prism 直棱柱；shell 只有四周立面；taper 从 polygon 渐变到 top；hip 四坡顶；vault 沿长边的拱顶 */
  shape: 'prism' | 'shell' | 'taper' | 'hip' | 'vault';
  polygon: Vec2[];
  top?: Vec2[];
  /** 底面与顶面标高（米） */
  z: [number, number];
  material: ModelMaterial;
}

/** 会场周边对公众开放的停车场。单独成表，不认识它的旧版本应用会直接忽略 */
export interface ParkingLot { id: string; name: string; level: LevelId; at: Vec2; /** 车位数 */ capacity?: number; note?: string }

/** 可观察范围：以场馆为中心的圆。平面图看不到圆外；立体视图在圆外 surround 米内显示低精度远景 */
export interface Extent { center: Vec2; radius: number; surround: number }

export interface VenuePackage {
  format: Format<'venue'>;
  schema: 1;
  id: string;
  version: string;
  name: LocalizedName;
  georef: GeoRef;
  levels: Level[];
  /** 默认视图：官方配置图朝向 */
  view: { center: Vec2; zoom: number; bearing: number };
  bounds: [Vec2, Vec2];
  /** 没有时以 bounds 的矩形为范围 */
  extent?: Extent;
  spaces: Space[];
  pois: Poi[];
  basemap: BasemapFeature[];
  /** 圆外的低精度建筑与干道，只用于立体视图 */
  far?: BasemapFeature[];
  network: NetworkData;
  conditions: AccessCondition[];
  sources: SourceRef[];
  disclaimer?: string;
  /** 场馆外形，用于 3D 显示 */
  model?: ModelPart[];
  parking?: ParkingLot[];
  /** 停车场清单的说明：场馆自有停车场的情况等 */
  parkingNote?: string;
  /** 当地时区，新建展会工程时的默认值；省略为 Asia/Tokyo */
  timezone?: string;
  /** 包内文字的译文：语言 → 原文 → 译文 */
  i18n?: Partial<Record<'zh' | 'en', Record<string, string>>>;
}

// ───────────────────────── 展会包 ─────────────────────────

export interface EventDay {
  id: number;
  date: string;
  label: string;
  weekday: string;
  /** 官方没有公布、或没有查到时省略 */
  hours?: { circle: [string, string]; corporate?: [string, string] };
}

export interface EventBlock {
  /** 块字符，如 ア / あ / A / a */
  name: string;
  /** 编号前缀中的地区字，如 東 */
  area: string;
  level: LevelId;
  wall?: boolean;
  /** 该块不设摊的日期 */
  absentDays?: number[];
  /** 图上块标的位置，可有多处 */
  labels: Vec2[];
}

export const DESK_BLOCKED = 1;

/** 桌位列式存储，长度单位 cm，角度单位度。 */
export interface DeskColumns {
  block: number[];
  no: number[];
  space: number[];
  x: number[];
  y: number[];
  w: number[];
  h: number[];
  /** 顾客所在一侧的方向角（0 = +x，逆时针） */
  face: number[];
  /** a → b 的方向角 */
  seq: number[];
  /** 通道上的到访点 */
  ax: number[];
  ay: number[];
  flags: number[];
}

export interface CorporateBooth {
  no: string;
  space: string;
  polygon: Vec2[];
  access: Vec2;
}

export interface EventZone {
  id: string;
  name: string;
  level: LevelId;
  polygon: Vec2[];
  kind: 'closed' | 'notice' | 'cosplay' | 'other';
}

/** 从车站前往时可选的会场入口 */
export interface EventEntrance {
  /** 场馆包或展会包中的地点 id */
  poi: string;
  name: string;
  /** 谁、什么时候走这里 */
  note?: string;
}

/** 中国的展位编号「3A24」「4号馆H02」：数字是馆号。没有摊位地图时据此标到所在的馆 */
export interface HallCode {
  /** 编号里的馆号，如 "3" */
  hall: string;
  /** 规范写法里馆号的样子，如 "3"（3A24）或 "4号馆"（4号馆H02） */
  label: string;
  space: string;
  level: LevelId;
  /** 馆的中央，以及走到那里的通道上的点 */
  at: Vec2;
  access: Vec2;
}

export interface EventPackage {
  format: Format<'event'>;
  schema: 1;
  id: string;
  version: string;
  name: LocalizedName;
  /** 虚构的示例展会，不对应真实活动；App 会一直标明 */
  sample?: boolean;
  venue: { id: string; minVersion: string };
  timezone: string;
  days: EventDay[];
  numbering: {
    pad: number;
    splits: string[];
    /** 企业摊位编号的规范前缀与数字位数范围 */
    corporate?: { prefix: string; digits: [number, number]; /** 编号自带字母（CPA01）时列出全部字头；此时企业编号就是完整写法，不再加前缀 */ heads?: string[] };
    /** 地区字不是「東西南」的展会：地区字 → 也认得的其他写法。块名可以是一到两个字母或天干 */
    areas?: Record<string, string[]>;
    halls?: HallCode[];
  };
  /** 当地货币（ISO 4217），省略为 JPY */
  currency?: string;
  /** 本届使用的馆，及其当届用途 */
  usage: { space: string; use: 'circle' | 'corporate' | 'cosplay' | 'closed'; note?: string }[];
  spaces: string[];
  /** 各馆所在楼层（冗余自场馆包，便于单独校验） */
  spaceLevels: Record<string, LevelId>;
  blocks: EventBlock[];
  desks: DeskColumns;
  corporate: CorporateBooth[];
  /** 展会期间的实体障碍（墙、柱、封闭区），仅用于显示与校验 */
  structures: { level: LevelId; polygons: Vec2[][] }[];
  zones: EventZone[];
  pois: Poi[];
  network: NetworkData;
  /** 封闭的场馆 portal 或空间 */
  closedPortals: string[];
  /** 入场口，以及主办方推荐下车的车站 */
  access?: { entrances: EventEntrance[]; recommended?: string; note?: string; /** 主办方关于驾车前来的规定 */ car?: string };
  /** 本展会特有的名称与说明的译文，键为原文；场馆包里已有的不必重复 */
  i18n?: Partial<Record<'zh' | 'en', Record<string, string>>>;
  conditions: AccessCondition[];
  /** 数据质量说明，在 App 内展示 */
  quality?: { desks: number; corporate: number; notes: string[] };
  sources: SourceRef[];
}

// ───────────────────────── 用户数据 ─────────────────────────

export type VisitStatus = 'todo' | 'visited' | 'bought' | 'soldout' | 'skipped';
/** 1 必去 · 2 想去 · 3 顺路 · 4 备选 */
export type Priority = 1 | 2 | 3 | 4;

export interface ShopItem {
  id: string;
  name: string;
  price?: number;
  qty: number;
  status: 'todo' | 'bought' | 'soldout';
}

export interface ExternalLink {
  url: string;
  label?: string;
}

/** 清单条目对应的活动资料（见 info.ts）。时间与地点以资料为准，个人状态留在条目里 */
export interface InfoRef {
  dataset: string;
  type: 'place' | 'activity' | 'material';
  id: string;
  /** 只要其中这几场；省略表示任选一场 */
  sessions?: string[];
  /** 物料的哪一种领取方式 */
  offer?: string;
  /** 时间没有公布，用户同意按开放时间安排 */
  anytime?: boolean;
}

export interface Entry {
  id: string;
  eventId: string;
  /** 展会日序号；null 表示未指定 */
  day: number | null;
  /** 规范编号，如「東ア-14a」；自定义标记可为空 */
  code: string | null;
  /** 自定义标记的位置；有 code 时忽略 */
  spot?: { level: LevelId; at: Vec2 } | null;
  name: string;
  author?: string;
  links: ExternalLink[];
  items: ShopItem[];
  /** 图片存于独立的 blob 表，这里只留 id */
  images: string[];
  budget?: number | null;
  priority: Priority;
  status: VisitStatus;
  tags: string[];
  note?: string;
  /** 最早可到时间 / 最晚到达时间，HH:MM */
  openFrom?: string | null;
  deadline?: string | null;
  /** 预计停留分钟（含排队） */
  stayMin?: number | null;
  ref?: InfoRef;
  createdAt: number;
  updatedAt: number;
}

export interface UserPosition {
  level: LevelId;
  at: Vec2;
  source: 'manual' | 'booth' | 'gps' | 'visit' | 'ocr';
  /** 估计误差（米） */
  accuracy: number;
  time: number;
  label?: string;
}
