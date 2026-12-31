# 地图数据包

| 目录 | 内容 | 许可与来源 |
| --- | --- | --- |
| `venues/tokyo-big-sight/` | 场馆轮廓、周边底图、馆间通道 | 由 OpenStreetMap 数据加工，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供，使用时须署名 **© OpenStreetMap contributors** |
| `events/demo/` | 虚构的示例展会：配置图 PDF、工程、展会包 | 由 `tools/build-demo.ts` 生成，[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `recipes/` | 布局规则：怎样读取某届展会的官方 PDF | 本项目自己确定的解析参数，MIT。不含官方图面、摊位坐标、展台外形或名单 |

**不要提交**官方配置图 PDF、由它生成的展会包（`*.event.json`）、截图、插画、Logo 或社团名单。`npm test` 会检查这条边界。

需要用官方 PDF 测试时，运行 `npm run pack:fetch` 下载到本机的 `.sources/`，该目录不进仓库。

各部分的许可范围见 [NOTICE.md](../NOTICE.md)，格式见 [docs/数据包格式.md](../docs/数据包格式.md)。
