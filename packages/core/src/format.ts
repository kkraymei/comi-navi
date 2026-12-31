/**
 * 数据文件的格式标识。0.3.0 起写 `cmmap.*`；更名前（ComiNavi）的文件写的是 `cominavi.*`，
 * 结构完全相同，读取时一律接受，用户的备份、已装的地图包和地图工程不需要转换。
 */
export type FormatKind = 'venue' | 'venue-source' | 'event' | 'project' | 'index' | 'list' | 'import';
export type Format<K extends FormatKind> = `cmmap.${K}` | `cominavi.${K}`;

export const isFormat = <K extends FormatKind>(v: unknown, kind: K): v is Format<K> => v === `cmmap.${kind}` || v === `cominavi.${kind}`;
