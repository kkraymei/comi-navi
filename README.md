# CMMap 漫展地图

**CMMap – Convention Map & Route Planner**

离线可用的漫展地图与巡回路线规划，中文与英文界面。收录东京 Big Sight、广州保利世贸博览馆和国家会展中心（上海）。真实展会的摊位地图由你导入主办方公布的配置图（PDF 或图片），在自己的设备上自动生成。

[下载 Android 安装包](https://github.com/kkraymei/comi-navi/releases/latest) · [用户手册](docs/用户手册.md) · [地图编辑器手册](docs/地图编辑器手册.md) · [添加新的展会](docs/更新到新一届.md)

<p>
<img src="docs/images/stack.webp" width="19%" alt="完整的场馆立体模型与路线">
<img src="docs/images/floor.webp" width="19%" alt="选中一层，上面的楼层变成半透明">
<img src="docs/images/kana.webp" width="19%" alt="假名表选摊位，标注罗马字">
<img src="docs/images/access.webp" width="19%" alt="从附近车站到会场入口的步行路线与停车场">
<img src="docs/images/english.webp" width="19%" alt="English interface">
</p>

截图中的展会、摊位与社团均为虚构。

**English:** CMMap is an offline convention map and route planner. It covers Tokyo Big Sight, Poly World Trade Center Expo (Guangzhou) and NECC (Shanghai), has a full English interface, and includes a kana picker so you can find a booth without a Japanese keyboard. For a real event, import the organizer’s published layout PDF and the map is built on your own device. [Download the Android APK](https://github.com/kkraymei/comi-navi/releases/latest).

> **非官方软件**，与任何展会主办方、场馆、社团或企业均无关。地图可能有误，请以现场标识与工作人员的指示为准。
> Unofficial app, not affiliated with any event organizer or venue. / 非公式アプリです。イベント主催者・会場とは関係ありません。
> [声明 / Disclaimer / 免責事項](DISCLAIMER.md) · [隐私政策 / Privacy / プライバシー](PRIVACY.md) · [许可与数据来源](NOTICE.md)

本项目原名 ComiNavi，从 0.3.0 起改名。可以直接覆盖安装，清单会保留。

## 能做什么

- **由官方图生成地图**：选择官方配置图，在本机读出编号、桌位与通道。东京 Comic Market 用 PDF，上海 COMICUP 33 用主办方发布的场地图原图。文件不上传，也不保存。
- **找摊位**：输入「東ア14a」「ア14」「企業1111」等写法都能定位，也可以直接点地图。没有日语输入法时，用假名表点选，或输入罗马字 `shi45b`。
- **没有公开平面图的展会**：第 40 届广州萤火虫（2027 年 1 月）与 BilibiliWorld 2026 的编号标到所在的馆，例如「4号馆H02」「3A24」，馆与馆之间照样导航。
- **看懂场馆**：完整的立体模型；选中一层时，上面的楼层变成半透明。
- **管理清单**：粘贴一串编号即可批量导入；每个摊位可记商品、价格、图片、链接、优先级、截止时间和访问状态。
- **活动资料与 Coser 在场时间**：导入舞台、摄影会、无料等资料文件；粘贴公开的行程文字，看谁现在在场。
- **规划路线**：沿真实可走的通道计算，考虑距离、优先级、开场与截止时间、活动时段、收摊时间、无台阶需求。进度变化后自动重排。
- **跨馆导航**：东、西、南各馆与 1F、2F、4F 之间按扶梯、电梯、单向通道给出逐步指引。
- **从车站到入口**：选车站和入口就能导航，也可以在地图上叠加附近 10 个车站、巴士站到西南入口和东入口的步行路线，以及附近公共停车场。
- **定位**：输入身边看到的摊位编号校准；室外可用 GPS；也可在地图上点选。
- **离线**：地图、搜索、规划、导航都在本机完成。只有检查更新会联网，可以关闭。
- **你的数据归你**：清单只存在本机，可导出备份，或用链接、二维码、文件分享给同伴。

软件不提供官方配置图、社团名单、社交媒体内容或库存信息。

## 安装

| 平台 | 方法 |
| --- | --- |
| Android 8.0 以上 | 从 [Releases](https://github.com/kkraymei/comi-navi/releases/latest) 下载 `.apk` 安装 |
| iPhone / iPad | 需要先把网页版部署到 HTTPS 网址，再用 Safari 打开并「添加到主屏幕」，见[部署网页版](docs/发布流程.md#部署网页版) |
| 电脑 | 按下面的步骤在本机运行 |

安装后先显示虚构的示例展会，可以试用全部功能。真实展会见[用户手册 → 生成展会地图](docs/用户手册.md#生成展会地图)。

## 在电脑上运行

需要 [Node.js](https://nodejs.org/) 24 或更新版本。

Windows 可以直接用自带脚本，首次运行会自动安装依赖：

```powershell
.\cmmap.cmd
```

```powershell
.\cmmap.cmd editor
```

第一条打开导航 App，第二条打开地图编辑器。其它系统：

```bash
npm ci
npm run build
npm run preview          # http://localhost:4180
npm run preview:editor   # http://localhost:4181
```

## 仓库结构

```
packages/core     编号、坐标、路网、规划、导入导出，不依赖界面
packages/mapkit   配置图解析、配准、路网生成，供 App、编辑器和命令行共用
apps/navi         导航 App（网页版，也是安装包的内容）
apps/editor       地图编辑器
apps/android      Android 外壳
packs/venues      场馆包：建筑、周边底图、馆间通道，长期不变
packs/recipes     布局规则：怎样读某届展会的官方 PDF 或图片，不含图面与摊位坐标
packs/events      展会包：虚构的示例展会，以及只有日期、入场口和用馆的展会
tools             数据生成、校验、测试与打包脚本
```

场馆、展会、用户数据三者分开存放和升级。

## 开发

| 命令 | 作用 |
| --- | --- |
| `npm run dev` / `npm run dev:editor` | 开发服务器 |
| `npm run check` | 类型检查、单元测试、数据包校验 |
| `npm run e2e` | 在真实浏览器里走完导航 App 与编辑器的全部流程（先 `npm run build`） |
| `npm run ui-scan` | 320 px 窄屏、无障碍与英文漏译扫描 |
| `npm run screenshots` | 用示例展会重新生成文档截图 |
| `npm run apk` | 构建已签名的 Android 安装包 |

更多说明：[架构](docs/架构.md)、[数据包格式](docs/数据包格式.md)、[发布流程](docs/发布流程.md)、[测试与验收](docs/测试与验收.md)、[合规整改报告](docs/合规整改报告.md)、[前期调研](docs/调研报告.md)、[更新记录](CHANGELOG.md)。

请不要在 Issue 或 PR 中提交官方 PDF、配置图截图、插画、Logo 或社团名单。

## 许可

- [MIT 许可](LICENSE)只适用于自主开发的代码与原创内容。
- 场馆地图含 OpenStreetMap 数据，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供，© OpenStreetMap contributors。
- 各部分适用的许可、数据来源与第三方组件见 [NOTICE.md](NOTICE.md)。
- 权利人可通过 [GitHub Issues](https://github.com/kkraymei/comi-navi/issues/new) 联系更正或移除，说明见 [NOTICE.md 第 7 节](NOTICE.md#7-权利人联系与内容移除)。
