# CMMap 通用导入规范 v1.1
 
状态：CMMap 0.4.0 起已实现（本文按 0.3.0（51e7f0a）的地图、清单和导航模型起草）。用法见[用户手册](用户手册.md#导入活动资料)。  
配套：[JSON Schema](IMPORT.schema.json) · [虚构 JSON 示例](IMPORT.example.json) · [同内容 CSV 示例](IMPORT.example.csv) · [普通表格模板](IMPORT.template.csv)。

v1.1 新增：`summary`（简介）、`organizer`（活动与物料也可写企业名）、活动类型 `task`（打卡/任务）。`schema` 仍为 1，v1.0 文件不用修改。CMMap 0.4.1 起支持；0.4.0 会忽略前两个字段，并把 `task` 活动列为不能导入的条目。

## 1. 目标与边界

- 每届只维护地图、编号规则及公共通行网络；用户/AI/社团可以离线导入各自搜集的展位、公开活动、物料资料，无需开发者搜集全量动态名录。
- 保留地图包 `cmmap.venue/event/project` 与现有个人清单 `cmmap.list` 的边界。新格式 `cmmap.import` 是用户资料覆盖层，不修改官方地图、路径节点、闭馆条件或另一届数据。
- 地点、活动、物料三类关系：地点 1:N 活动；活动 N:M 出演者（作为活动内 participants，不单独建设人物数据库）；物料 1:N 领取/购买方式，可关联地点或活动。
- 不导入私人联系方式、住宿、交通行踪、实时个人坐标、未公开拍摄计划。个人 Coser 相关信息限本人/主办方公开邀请的公共活动。资料留在用户设备，来源链接默认不自动打开或请求网络。
- 一份导入包仅对应一届展会；同日多摊、多日同摊、多活动同地、同物料多渠道均可表达。

## 2. 文件与身份

| 字段 | 约束 |
|---|---|
| format | 固定 cmmap.import |
| schema | 整数 1；未知主版本拒绝，既有资料不变 |
| eventId | 与地图包 id 精确匹配，例如 c109；不是自由显示名 |
| timezone | 展会 IANA 时区，例如 Asia/Tokyo，必须与已安装展会一致 |
| datasetId | 来源数据集稳定命名空间，不依赖文件名或导入时间；不同来源可共存 |
| revision | 同一 datasetId 内从 1 递增；同版本不同内容视为冲突 |
| generatedAt | 带 UTC 偏移的 RFC 3339 时间 |
| sources, places, activities, materials | 数组；空数组合法。未知字段不得静默吞掉，预览列出，严格模式拒绝 |

稳定实体键为 (eventId, datasetId, type, id)，内部 session/offer id 在所属实体内稳定。不要用姓名、时间、日期、全行哈希当唯一身份；同一活动改时不应变成新活动。跨数据集默认不自动合并，基于地点/日期/标题/公开来源提出候选，需用户确认。保留原文、来源与规范化后的值。缺字段不是“取消”，也不是“清空”。

## 3. 公共字段

地点、活动、物料公共键：id（稳定）、name（显示名）、aliases（可选别名）、state（active/cancelled/withdrawn/unknown）、confidence（confirmed/tentative/unknown）、sourceIds（数组）、updatedAt（可选）、summary（可选，一两句话的简介，300 字以内，企业收起时显示）、note/tags（可选）。
 
confidence 与用户访问进度分离；confirmed 表示有可追溯的明确资料支持，不等于展会现场保证。存在争议时降为 tentative，不把“没有找到公告”写成取消。confirmed 必须关联可审查来源；未核实或用户自建目标可保留 unknown。source 对象：id、title、kind（official/participant/secondary/user/other）、retrievedAt；可选 HTTP(S) url、publishedAt、note。来源必须引用存在的 sourceId。不得把第三方传闻标作官方。

## 4. 地点/展位 places

| 字段 | 含义 |
|---|---|
| locator.kind | circle / corporate / zone / poi / custom / unknown |
| locator.code | 同人如 西め-34ab、企业如 企業-1111，必须是字符串 |
| locator.spaceId / hallLabel | 可选地图空间 id / 信息源原始馆名，馆名用于交叉核对而非覆盖坐标 |
| locator.zoneId / poiId | 已有公开区域或设施标识；区域亦可用 spaceId |
| locator.level / at / mapVersion | 仅 custom 使用，必须成组存在；场馆局部米坐标而非经纬度，绑定地图版本 |
| locator.raw | 原始编号或区域名称（可选） |
| dates | ISO 日期数组，至少一天；地理同址但不同日的不同社团使用不同 place id |
| organizer / works | 可选企业或主办名称、作品名数组。界面按企业归类：先看活动或物料自己的 organizer，再看地点的 organizer，都没有时用企业摊位的名称 |

编号标准化复用 normalizeText + parseBooth + EventIndex.resolve：全半角、日/中文地名、a/b/ab、企业前缀；仅对明确指定的企业编号列处理整数浮点文本（1111.0→1111），禁止把自由文本金额当企业编号。保留 ab 双摊，不拆成两个摊主或两次到访。输入应保留馆名；如地图 1242 与资料馆号不一致，提示冲突，人工确认后才能采用。不存在/尚未生成地图时仍能保存待定位的资料，但不能导航；生成/升级地图后重新解析，不修改资料身份。区域可导航至经过验证的公共区域入口，不推断人的具体站位。

## 5. activities 活动（含官方 Coser）

| 字段 | 含义 |
|---|---|
| kind | photo / stage / signing / meet / distribution / ticket / task（打卡、集章、任务）/ demo / game / other |
| organizer | 可选企业或主办名称；同一摊位有几家企业时必须写，否则会归到一起 |
| placeId | 默认地点引用（可省略表示未知）；每个 session 可覆盖该地点 |
| participants[] | name、kind、role、aliases、sourceIds、可选 sessionIds |
| participants.kind | official_coser / guest_coser / community_coser / performer / speaker / staff / other |
| participants.sessionIds | 明确只在某些场次出演时使用；省略表示只确认活动级关联，不能推断全天、每场都在 |
| sessions[] | 至少一项，每项具有 id、date、kind、confidence、state、sourceIds，可附 placeId、start、end、arrivalBy、note |
| visitRule | any_one（任选一场满足目标）/ all_required（明确要求每场；这不是默认） |
| requirements[] | 摄影许可、预约资格、整理券等原始条件 |
| relatedActivityIds | 相关活动，例如先领整理券；仅建立关联，不自动假设用户已获得资格 |
| works | 作品、品牌关键词；支持多人同摊及按作品检索 |

活动是业务记录，session 是可参加时段。每个 session 的 date 为展会当地日期，使用 HH:MM；不得将 Day3 当 3 日或把 JST 转为设备时区。必须在展会有效日期内，地点也须适用该日。跨午夜拆成两天的时段，且需有效场馆开放信息。

**Coser 出场怎样写**：每位 Coser 写在 `participants` 里，`kind` 用 `official_coser` / `guest_coser` / `community_coser`，出场时段写在 `sessions`，活动类型用 `photo`。舞台、签名、派发另立活动，同一人名字与角色写法保持一致，界面会把同一企业下同一人的时段合成一行。

- 多人共用一个活动且场次不同时，用 `sessionIds` 写明各人的场次；不写会提示“没有写明是哪几场”。
- 时间没公布就用 `unknown`，原话写进该场次的 `note`（如“约 14:00–16:00”），界面会显示，但不会当成确定时间。
- 只有集体环节、没有具体名单时，写成 `stage`，不要把集体时间写成个人场次。

时间语义：

| kind | start/end | 规划 |
|---|---|---|
| range | 两者必填，start < end | 可在窗口内到达并完成预计停留 |
| fixed | 两者必填，start < end | 固定节目，必须能在 start 前到达（arrivalBy 可更早），结束时间为 end |
| start_only | start 必填，无 end | 仅公布开始时间；不伪造结束；显示提醒，由用户确认预计停留/最晚到达才纳入严格计划 |
| unknown | 两者都缺失 | 可收藏、展示，默认不当作确定时窗；仅用户选择后按地点开放时间作为弹性目标，明确承诺不足 |

arrivalBy 是需提前排队/签到的最晚到达时间，不能晚于 fixed 开始时间；range 不应早于可进入区域开门时间，冲突提示人工确认。固定场次、领取券、摄影各自可有独立目标与状态。活动取消不取消地点或其他活动。所有时窗按当地时间处理，确认时间与参与者分别关联来源。

## 6. materials 物料/商品

| 字段 | 含义 |
|---|---|
| kind | merchandise / freebie / bonus / ticket / digital / other |
| variant / sku / works | 可选款式、商品编号、作品 |
| offers[] | 至少一个获取方式，每个含 id、method、availability、state、confidence、sourceIds |
| placeId / activityId | 至少一个引用；两者俱有时必须一致或明确为活动领取地点 |
| sessions[] | 可选领取窗口，缺省从关联活动或地点开放时间获得可用范围，但不得推断库存/发放时间；不明标记 unknown |
| method | free / purchase / gift_with_purchase / task / raffle / reservation / ticket / unknown |
| conditions[] | 原文条件：关注官方账号、打卡、消费、预约、整理券、抽奖等；不自动替用户完成 |
| price / minSpend | 金额+ISO 货币；同 offer 区分价格、消费门槛，0 只有明确免费时写；未知省略 |
| limitPerPerson | 正整数或省略 |
| availability | announced / available / sold_out / ended / unknown；发布不等于有货，未知不等于零 |
| note | 限量、随机、携带要求等 |

一件物料可同时为不同活动、不同日期或线上/线下提供不同 offers；同款不同规格可用独立 material id。数字物料不必创建实体导航点：使用 unknown 地点或者关联线上活动，默认不加入路线。若资料明确“售罄”，排除领取目标但不删除历史状态。限量/抽奖非保证。将商品价格与消费门槛、预算、本人已购数量分开，个人数据不写入公共导入包。

## 7. CSV/TSV 与其他格式

推荐 JSON；兼容中/日/英文通用 CSV。**无损标准 CSV**：每行一实体，固定表头 `format,schema,eventId,timezone,datasetId,revision,generatedAt,recordType,id,payloadJson`。recordType = source/place/activity/material；payloadJson 是相应 JSON 对象（含同一 id），按 CSV 双引号转义。各行包头必须一致；解包构造原始 JSON arrays，顺序无关。CSV 为 UTF-8 BOM 可选、CRLF/LF、RFC 4180 引号和换行；TSV 使用 tab。支持旧 Shift_JIS 必须检测解码错误并让用户选择重解码。不得用字符串 split(',') 当 CSV parser。完整包优先 JSON/ZIP，zip 中只接受约定清单与经过限制校验的文件。

**普通 CSV 映射**（非无损标准，作为适配器）：允许列名别名、手动字段映射及保存模板。最低列 `类型,ID,日期,编号/区域,名称`，不明类型要求用户确认。可选企业、简介、馆、作品、角色、出演者、官方身份、时段、领取条件、价格、币种、库存状态、核验状态、来源链接。类型可写：摊位、Coser、舞台、签名、整理券、打卡、任务、试玩、无料、特典、物料。一位 Coser 一行，几个时段写在同一格，用“/”隔开；一格写几个人时，角色按相同顺序写同样数量。可以直接照[模板](IMPORT.template.csv)填写。ID 缺失：导入时生成且保存在映射/导出后复用，不将变更后的时间算新活动；多行同 ID 按场次/offer 子 ID 合并。若仅能解析部分字段，应保留原行并显示丢失/歧义，不退回自由文本伪装成功。

C109 CSV 映射示例（用户数据不随仓库发布）：Day2 摊号→Day2 地点；艺名/社团代表→地点名称/活动出演者（需已知身份）；Day3 企业摊号→Day3 独立地点；企业馆→核对字段；企业/作品→地点/活动作品；角色→participant.role；已公布时间(JST)→session；Day3状态→confidence；两列来源分别保留并作用于对应记录。53 条确认出演和 2 条待确认分开；154 条无企业公告仅导入其 Day2 资料或待核验区，不生成 Day3 导航目标。同一企业摊 2621 可关联多个作品和多个活动。没有精确时间的活动不硬编码全天，不能用第一段时间覆盖其余场次。

## 8. 导入过程与合并

1. 识别格式/编码、大小和版本；解析到 staging，不直接写库。
2. 核验 eventId、timezone、日期、字段类型、枚举、长度、引用、重复 ID、时间先后、货币和数量；源链接仅 http(s)，HTML/公式当纯文本。拒绝未知主版本、非法引用、跨展会覆盖、非法坐标，限制行数/压缩解包大小/字符串长度。对多行 CSV 导出防公式注入，不影响 JSON 原值。
3. 地图解析与警告：未生成地图、编号歧义、馆号冲突、不可通行、日期不符、来源不明确、未知字段、未公布时段；区分结构错误与暂不可导航。不要自动选择相似摊号。
4. 预览按类型/日期/确认状态统计新增、更新、未变、冲突、待定位、跳过；可多选或只导入已确认项，显示原始字段与转换结果。
5. 对同键、同 revision、同内容幂等；更旧版本提示并默认跳过；同 revision 内容不同停止该记录。更高 revision 只更新外部资料层，缺失字段不删除原值；显式取消/撤回可更新状态。其他来源候选需核验。保留用户收藏、优先级、备忘、访问/购买状态、用户标记及图片，不因资料刷新覆盖。
6. 批次原子写入，失败回滚；支持撤销最近导入，记录数据集、版本、哈希、成功/失败行和错误码。允许用户显式选择“仅导入有效项”，失败项可导出复核，不静默丢行。
7. 导出既可保存原始数据契约，也可生成独立个人备份；分享默认不包含个人状态/备注，不上传到服务端。ZIP/JSON/CSV 的语义往返一致；若旧分享码表达不了多场时段/条件，禁止静默降级，提示导出兼容子集或完整包。

## 9. 路线集成及界面

- 展位位置仍用 EventIndex、NavGraph。一个地图 marker 可展开全部活动/物料；筛选日期、馆、作品、类型、Coser、已确认/待确认、免费/付费、截止时间、可参加/售罄、收藏。
- 独立用户目标与事件/物料关联，只有用户选择的目标加入路线。一个活动多个可选 session 时，只需完成其中一场（any_one），不把多场当成必须重复走访；all_required 显式选择。多个同地目标若时间兼容可以共用停靠，分别结算完成状态及所需停留。
- 固定节目需及时到达并留到结束；range 必须检查 stop.start + stay ≤ window.end，不只是 arrival ≤ deadline。领取券是可单独勾选前置目标，提示资格未知。与展会闭馆、地区开放、通行规则取交集；冲突列明原因。未知结束时间/具体地点不会自动变成全天可访问。临时取消重新规划，不抹去用户已到访记录。
- Map-only、现有单摊清单、自由文本、WebCatalog、旧 cmmap.list/cominavi.list、QR 分享继续可用。新格式与旧清单并行，迁移必须保留旧 ID、日期、图片和个人状态。先实现导入/预览/地图定位，再补多时间窗口和活动目标引擎，再做分享与导出。

## 10. 实施与验收

建议改动：`packages/core/src/format.ts` 新增格式类型；`types.ts`/新模块定义数据契约；`importer.ts` 仅负责适配器；`share.ts`/存储层处理版本与独立资料、用户数据分离；`ImportDialog.tsx` 增加映射、预览与冲突；`apps/navi/src/plan.ts` + `packages/core/src/planner.ts` 支持可选时窗、fixed/领取前置和停留结束约束。不要修改地图包结构来存动态资料。

最低验收案例：
- JSON、无损 CSV、普通映射 CSV 导入结果语义等价；UTF-8 BOM、Shift_JIS、双引号/换行、日文平假名、大小写、1111.0、ab 等边界。
- C109 209 行中 53 confirmed、2 tentative、154 未确认 Day3；53 人对应 20 个企业位置，全部保留，不把同摊多人或跨日数据合并错误；Day2 的 209 行对应 207 个不同编号，可以分开身份或同址关联。
- 1242 馆号冲突、没有地图、换图、闭馆、未知编号、无坐标不导致误导航；保存待定位项。
- 同摊三人、相同人物不同作品、跨日同摊不同人、替代场次、时间相撞、开始时间已过、结束前停留不足、售罄、取消、只公布开始时间、未知时间均有明确预览和路线结果。
- 同一文件二次导入不产生重复；revision 升级改时保留用户已访问、收藏与购买状态；非法引用、跨展会更新、错误时间、恶意公式/URL 与超大文件阻断；错误批次回滚。导出再导入与原数据语义一致。
- 现有旧清单、分享、路径、移动端离线均回归通过；未知新格式旧版应提示更新，不破坏历史数据。测试不依赖真实个人资料或未授权官方 PDF。

附注：当前检查发现本地 C109 地图有 5,607 同人桌位和 127 企业展位；所有已确认企业编号可解析。样例完全虚构，仅演示契约，不是 C109 日程。此规范不直接启动软件开发、不修改代码、不发布 GitHub。
