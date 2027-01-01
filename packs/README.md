# 地图数据包

| 目录 | 内容 | 许可与来源 |
| --- | --- | --- |
| `venues/tokyo-big-sight/` | 场馆轮廓、周边底图、馆间通道 | 由 OpenStreetMap 数据加工，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供，使用时须署名 **© OpenStreetMap contributors** |
| `venues/poly-pwtc/`、`venues/necc-shanghai/` | 广州保利世贸博览馆、国家会展中心（上海），内容同上 | 同上。馆的位置与尺寸由公开的文字参数推算，来源写在各自的 `venue.source.json` |
| `events/firefly40/`、`events/bw2026/` | 没有公开平面图的展会：日期、开放时间、入场口、用馆、馆号写法 | 本项目整理的事实，MIT。没有摊位位置、名单与图面 |
| `events/demo/` | 虚构的示例展会：配置图 PDF、工程、展会包 | 由 `tools/build-demo.ts` 生成，[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `recipes/` | 布局规则：怎样读取某届展会的官方 PDF 或图片 | 本项目自己确定的解析参数，MIT。不含官方图面、摊位坐标、展台外形或名单 |

**不要提交**官方配置图（PDF 或图片）、由它生成的展会包（带摊位的 `*.event.json`）、截图、插画、Logo 或社团名单。`npm test` 会检查这条边界。

需要用官方 PDF 测试时，运行 `npm run pack:fetch` 下载到本机的 `.sources/`，该目录不进仓库。

各部分的许可范围见 [NOTICE.md](../NOTICE.md)，格式见 [docs/数据包格式.md](../docs/数据包格式.md)。
