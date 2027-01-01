# 许可范围与数据来源

本文件说明仓库和安装包里每一部分内容适用什么许可。[LICENSE](LICENSE) 中的 MIT 许可**只覆盖第 1 节**列出的内容。

*English summary: the MIT License covers only code and content created for this project (section 1). The venue map is derived from OpenStreetMap and is licensed under ODbL 1.0 (section 2). No official event layout, logo or artwork is distributed; official PDFs are supplied by the user and processed on their own device (section 4).*

## 1. MIT 许可适用的内容

由本项目自主开发的部分：

- `apps/`、`packages/`、`tools/` 中的源代码
- App 图标、地图符号、界面文字
- `docs/` 等目录中的文档，以及用示例展会制作的截图（截图里的底图含 OpenStreetMap 数据，见第 2 节）
- `packs/recipes/` 中的布局规则，即本项目自己确定的解析参数与说明文字
- `packs/events/firefly40/`、`packs/events/bw2026/` 中整理的日期、入场口与馆号规则，不含摊位位置

`packs/events/demo/` 的示例展会（含 `demo.pdf`）由 `tools/build-demo.ts` 虚构生成，以 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 提供，不对应任何真实展会。

## 2. OpenStreetMap 数据：ODbL 1.0

`packs/venues/` 下各场馆（东京 Big Sight、广州保利世贸博览馆、国家会展中心（上海））与周边的地图由 OpenStreetMap 数据加工而成，**各场馆包整体按 [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供**：

- 使用时须署名 **© OpenStreetMap contributors**，并指向 <https://www.openstreetmap.org/copyright>。App 地图左下角常驻显示这一署名。
- 公开使用修改后的场馆包时，须同样以 ODbL 提供修改后的数据。
- 重新生成所需的脚本与源文件都在本仓库：`npm run pack:osm`、`npm run pack:venue`。

## 3. 其他事实资料

| 资料 | 用到什么 | 没有收录什么 |
| --- | --- | --- |
| [臨海副都心パーキングマップ](https://www.tokyo-teleport.co.jp/parking/) | 停车场的名称、位置、车位数 | 原地图与图片 |
| 主办方公布的会场案内图、Information Map | 馆口与入口的约略位置、单向通行方向、入场时间，逐条写成文字或坐标 | 图面、插画、Logo |
| [保利世贸博览馆](https://baike.baidu.com/item/保利世贸博览馆)、[锦汉展场馆页](https://www.jinhanfair.com/cn/about/venue/floorplans) | 楼层、馆号、尺寸，单双号馆的南北位置，出入口与 B1 层，咨询台、医务室、行李寄存等服务点 | 图面与图片 |
| [国家会展中心（上海）官网](https://www.neccsh.com/cecsh/exhibition/venue.jspx) | 馆号、标高、净高、面积，设施所在的方位与数量 | 平面图与图片 |
| 国家会展中心 2021 年展馆使用手册，上海市商务委员会、澎湃新闻、上观新闻的公开报道 | 停车场编号与车位数、步行通道、咨询处的位置 | 原文、图面与图片 |
| [第 40 届广州萤火虫](https://show.bilibili.com/platform/detail.html?id=1007711)、[BilibiliWorld 2026](https://show.bilibili.com/platform/detail.html?id=1001653) 票务页，[上观新闻](https://www.shobserver.cn/sgh/detail?id=4018387) | 日期、开放时间、入场规定、用馆 | 海报、平面图、参展商名单 |

## 4. 不收录的内容

仓库与安装包都不包含：

- 官方配置图（PDF 或图片），以及由它截取、临摹、转换的图片
- 由官方配置图生成的完整摊位地图，包括摊位坐标、企业展台外形和墙柱图形
- 社团名单、企业名单、カタログ内容、插画与 Logo

真实展会只提供**布局规则**：图在第几页、解析范围、对齐用的控制点、馆口位置、每排编号从几到几等参数。用户自行取得官方 PDF 或图片后，在自己的设备上生成地图。官方图与生成结果都不会上传，App 也不会代为下载官方图。

官方图的著作权归原权利人。请只使用你有权使用的文件，生成的地图仅供个人参考，**不要再次公开分发**。

> 0.2.1 及以前的版本曾内置 C109 摊位地图。从 0.3.0 起已移除。

## 5. 第三方软件

安装包和网页版使用的开源组件：

| 组件 | 许可 |
| --- | --- |
| React、React DOM、Scheduler、Capacitor、fflate、qrcode-generator | MIT |
| MapLibre GL JS | BSD-3-Clause |
| idb、earcut、@capacitor/synapse | ISC |
| PDF.js | Apache-2.0 |
| PDF.js 附带的 CMap 文件（Adobe） | BSD-3-Clause |
| PDF.js 附带的 Foxit 字体 | BSD-3-Clause |
| PDF.js 附带的 Liberation 字体 | GPL-2.0，附字体嵌入例外 |
| 图片识别用的字形：由 Roboto 缩小取样 | Apache-2.0 |
| 图片识别用的字形：由 Noto Sans SC 缩小取样 | SIL OFL 1.1 |
| AndroidX、Apache Cordova（仅安装包） | Apache-2.0 |

许可全文随软件一起提供：App 的「更多 → 声明、隐私、数据来源与许可」，或网页版目录下的 `licenses.md` 与 `pdfjs/` 中的 `LICENSE` 文件。

QR Code 是 DENSO WAVE INCORPORATED 的注册商标。

## 6. 名称与商标

CMMap 是独立的软件名称。展会、场馆、企业的名称只用来说明地图对应的对象，归各自权利人所有。完整声明见 [DISCLAIMER.md](DISCLAIMER.md)。

## 7. 权利人联系与内容移除

如果你认为本项目的内容侵犯了你的权利，请在 [GitHub Issues](https://github.com/kkraymei/comi-navi/issues/new) 说明：

1. 涉及哪个文件、页面或版本；
2. 你的权利依据；
3. 希望更正还是移除。

Issue 是公开的，请不要填写不便公开的个人资料。核实后会尽快更正或移除，包括已发布的版本。
