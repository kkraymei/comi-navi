import { addEnglish } from '@cmmap/core';

/** 英文界面。键是代码里的中文原文；{0|stop|stops} 按数量选单复数。缺译由 tests/i18n.test.ts 检查。 */
addEnglish({
  // ── 通用 ──
  '，': ', ', '、': ', ', '（{0}）': ' ({0})', '{0}（{1}）': '{0} ({1})', '{0}：{1}': '{0}: {1}', '{0} 分': '{0} min', '不到 1 分': 'under 1 min', '{0} 小时 {1} 分': '{0} h {1} min', '{0} 米': '{0} m', '{0} 公里': '{0} km',
  '取消': 'Cancel', '关闭': 'Close', '保存': 'Save', '撤销': 'Undo', '重试': 'Try Again', '编辑': 'Edit', '添加': 'Add', '分享': 'Share', '导航': 'Navigate', '查看': 'View', '更新': 'Update', '下载': 'Download', '切换': 'Switch', '发送': 'Send', '文件': 'File', '加入': 'Add',
  '地图': 'Map', '清单': 'List', '路线': 'Route', '更多': 'More', '主导航': 'Main', '定位': 'Locate', '已定位': 'Located', '标记': 'Marker', '图片': 'Photo', '标签': 'Tags', '备注': 'Notes', '链接': 'Links', '日期': 'Day', '状态': 'Status', '优先级': 'Priority', '名称': 'Name', '作者': 'Artist', '预算': 'Budget', '商品': 'Items', '编号': 'Booth', '截止': 'Deadline', '停留': 'Stay', '不限日期': 'Any day', '不限': 'Any',
  '必去': 'Must', '想去': 'Want', '顺路': 'If nearby', '备选': 'Maybe', '未访问': 'To visit', '已到访': 'Visited', '已购入': 'Bought', '已售罄': 'Sold out', '已跳过': 'Skipped', '未购': 'To buy', '已购': 'Bought', '售罄': 'Sold Out', '到访': 'Visited', '跳过': 'Skip',
  '车站': 'Station', '入口': 'Entrance', '出口': 'Exit', '救护室': 'First aid', '咨询・窗口': 'Information', '集合点': 'Meeting point', '快递发送': 'Shipping', '贩售': 'Shop', '扶梯': 'Escalator', '楼梯': 'Stairs', '电梯': 'Elevator', '厕所': 'Toilet', '男厕': 'Men’s toilet', '女厕': 'Women’s toilet', '便利店': 'Convenience store', 'ATM': 'ATM', '巴士站': 'Bus stop', '餐饮': 'Food & drink', '寄存柜': 'Lockers',
  '东京 Big Sight（东京国际展示场）': 'Tokyo Big Sight', '正门': 'Main entrance',

  // ── 交通与入场口 ──
  '入场路线与停车场': 'Routes to the entrances and parking', '已显示附近车站到入口的步行路线': 'Showing walking routes from nearby stations', '看全部': 'Show All', '停车场': 'Parking', '{0} 个车位': '{0} spaces', '走不到': 'No route', '去这里': 'Go Here',
  '从这里步行到会场入口': 'Walk to the venue entrance', '从车站到会场入口': 'Station to Entrance', '官方推荐': 'Recommended', '从当前位置出发': 'From my position', '从 {0} 出发': 'From {0}', '在地图上显示入场路线与停车场': 'Show routes and parking on the map',
  '点一个车站，开始步行导航。时间按「更多」里的步行速度估算，不含排队。': 'Tap a station to start walking directions. Times use the walking speed set in More and don’t include queuing.', '巴士站与码头': 'Bus stops and pier', '附近公共停车场': 'Public parking nearby',
  '东京 Big Sight 自有的停车场没有列出：官网 2026 年 12 月 31 日显示均为包场或停用。开放时间与收费以运营方公告为准。': 'Tokyo Big Sight’s own lots aren’t listed: its website showed all of them reserved or closed on December 31, 2026. Check with the operator for hours and prices.',
  '停车场 {0} 无效': 'Parking lot {0} is invalid', '入场口引用的地点「{0}」不存在': 'Entrance refers to a missing place “{0}”',

  // ── 主界面与地图 ──
  '这台设备的浏览器没有启用 WebGL，无法显示地图。清单与路线文字指引仍可使用。': 'WebGL is turned off in this browser, so the map can’t be shown. Your list and written directions still work.',
  '场馆地图': 'Venue map', '平面': 'Flat', '立体': '3D', '全馆': 'All', '全馆立体外观': '3D view of the whole venue', '楼层': 'Floor', '有清单摊位': 'Has booths on your list', '显示方式': 'View', '切换朝向：官方配置图 / 正北': 'Switch between official map and north up', '我在哪里': 'Where am I', '找不到路线': 'No route found', '调整面板高度': 'Resize panel',
  '缩小到适合屏幕': 'Zoom out to fit', '放大到原始大小': 'Zoom in to full size', '摊位图片': 'Booth photo', '图片不在这台设备上。': 'This photo isn’t on this device.', '查看图片：{0}': 'View photo: {0}', 'CMMap 漫展地图': 'CMMap', '正在载入地图…': 'Loading map…', '无法启动': 'Couldn’t start', '有新版本可用': 'A new version is available',
  '显示版权信息': 'Show map credits', '不使用': 'Not in use', 'Cosplay 区': 'Cosplay area', '企业摊位': 'Corporate booths', '点选要标记的位置': 'Tap the place to mark',

  // ── 搜索与假名表 ──
  '我的清单': 'My list', '场馆区域 · {0}': 'Area · {0}', '编号、社团、设施': 'Booth or circle', '搜索摊位、清单或设施': 'Search booths, your list or facilities', '展会日期': 'Event day', '搜索结果': 'Search results', '在地图上查看': 'Show on Map',
  '没有找到。编号可以写成「東ア14a」「ア14」「企业1111」，也可以用罗马字「shi45b」。': 'No results. Booth codes can be written as 東ア14a, ア14 or 企業1111. You can also type the sound in Latin letters, like shi45b or east shi 45b.',
  '用假名表选择': 'Use the Kana Picker', '用假名表选择编号': 'Pick a booth from the kana table',
  '企业': 'Corporate', '东馆': 'East 東', '西馆': 'West 西', '南馆': 'South 南', '选择摊位编号': 'Pick a Booth', '地区': 'Area', '此处没有摊位': 'No booth here', '当天不设摊': 'closed on this day', '先选块，字母下方是罗马字读音': 'Pick the block letter first', '输入数字': 'Enter the number', '假名块': 'Kana blocks', '字母块': 'Letter blocks', '重新选块': 'Change block', '数字键盘': 'Number pad', '退格': 'Delete last digit', 'a / b 半桌': 'Half table', '整桌': 'Whole',

  // ── 摊位 ──
  '修改没有保存': 'Changes weren’t saved', '继续编辑': 'Keep Editing', '请填写摊位编号': 'Enter a booth code', '编号在本届地图中不存在，请核对': 'This booth isn’t on the event map. Please check the code', '清单里已有 {0}，两条都保留了': '{0} was already on your list. Both were kept', '图片保存失败': 'Couldn’t save the photo',
  '编辑摊位': 'Edit Booth', '添加标记': 'New Marker', '添加摊位': 'New Booth', '自定义标记：{0} 地图选点': 'Custom marker placed on {0}', '摊位编号': 'Booth code', '无法识别的编号格式': 'Not a booth code', '本届地图中没有这个编号': 'Not on this event’s map', '例如 東ア-14a、西め03b、企業 1111': 'e.g. 東ア-14a, 西め03b, 企業 1111', '没有编号，在地图上标记位置': 'No code? Mark it on the map',
  '社团名或备忘': 'Circle name or memo', '商品（合计 {0}）': 'Items ({0} in total)', '商品 {0} 名称': 'Item {0} name', '商品 {0} 单价': 'Item {0} price', '单价': 'Price', '商品 {0} 数量': 'Item {0} quantity', '删除商品 {0}': 'Remove item {0}', '添加商品': 'Add Item', '预算（日元）': 'Budget (JPY)', '留空按商品合计 {0}': 'If empty: items total {0}', '最早可到': 'Not before', '最晚到达': 'Arrive by', '停留（分）': 'Stay (min)',
  '移除图片': 'Remove photo', '添加图片': 'Add Photo', '每行一个': 'One per line', '只接受 http(s) 链接': 'Only http(s) links are accepted', '空格分隔': 'Separate with spaces', '删除摊位': 'Delete Booth', '使用这个编号': 'Use This Booth',
  '{0} 起': 'from {0}', '{0} 前到': 'by {0}', '{0}：{1}，点按切换': '{0}: {1}. Tap to change', '编号在本届地图中不存在': 'This booth isn’t on the event map', '壁位': 'wall booth', '地图选点 · {0}': 'Point on map · {0}', '已标记此处不通，路线会绕开': 'Marked as blocked. Routes will avoid it', '配置图上此处为柱位或没有摊位。': 'The official map shows a pillar or no booth here.', '该块在所选日期不设摊。': 'This block is closed on the selected day.', '停靠线路': 'Lines:', '未命名': 'Untitled', '改回「未访问」': 'Set back to “To visit”', '加入清单': 'Add to List', '我在这里': 'I’m Here', '更多操作': 'More actions', '此处不通': 'Blocked Here', '已复制': 'Copied', '无法访问剪贴板': 'Can’t access the clipboard', '复制编号': 'Copy Code',

  // ── 清单 ──
  '自定义标记': 'Custom marker', '标签（同时满足）': 'Tags (match all)', '最低': 'Min', '最低预算': 'Minimum budget', '最高': 'Max', '最高预算': 'Maximum budget', '有截止时间': 'Has deadline', '有图片': 'Has photo', '清除筛选': 'Clear Filters', '筛选清单': 'Filter list', '名称、编号、标签': 'Name, code or tag', '筛选': 'Filter',
  '已处理 {0} / {1}': '{0} of {1} done', '已花 {0} / 预算 {1}': '{0} spent of {1}', '排序': 'Sort', '按优先级': 'By priority', '按编号': 'By booth', '按截止时间': 'By deadline', '最近修改': 'Recently changed', '多选': 'Select', '全不选': 'Deselect All', '全选': 'Select All', '批量设置优先级': 'Set priority', '优先级…': 'Priority…', '批量设置日期': 'Set day', '日期…': 'Day…', '批量设置状态': 'Set status', '状态…': 'Status…', '删除 {0}': 'Delete {0}',
  '还没有摊位': 'No Booths Yet', '粘贴一串编号就能批量导入，比如：': 'Paste a list of booth codes to import them all at once, for example:', '東ア-14a 新刊套装 ¥1500 ★★★\n西め03b\n企業 1111 立牌 2200': '東ア-14a New book set ¥1500 ★★★\n西め03b\n企業 1111 Acrylic stand 2200', '在地图上标记位置': 'Mark a Place on the Map', '没有符合条件的摊位。': 'No booths match these filters.', '选择 {0}': 'Select {0}', '自定义 · {0}': 'Custom · {0}', '编号无效': 'Invalid code', '{0} 前': 'by {0}', '{0}/{1} 件': '{0}/{1} items', '{0} 图': '{0} {0|photo|photos}', '改回未访问': 'Set back to “To visit”', '标为已购入': 'Mark as bought',

  // ── 导入、导出 ──
  '文件过大': 'The file is too large', '分享的清单': 'Shared list', '分享码无法读取': 'Couldn’t read the share code', '文件无法读取': 'Couldn’t read the file', '批量导入': 'Import', '已导入 {0} 个摊位': 'Imported {0} {0|booth|booths}', '导入 {0}': 'Import {0}', ' · {0} 前': ' · by {0}', '第 {0} 行': 'Line {0}', '多个地区都有这个块，请选择': 'Several areas have this block. Choose one', '该块没有这个编号': 'This block has no such number', '本届地图中没有这个块': 'No such block at this event', '未注明 a / b': 'a / b not given',
  '识别 {0} 条': '{0} found', '{0} 条需要处理': '{0} to fix', '忽略 {0} 行': '{0} {0|line|lines} ignored', '要导入的文字': 'Text to import', '每行一个，编号写法随意：\n東ア-14a 某社团 ¥1500 ★★★ #新刊\n2日目 西め03b 13:00前\n企業1111 立牌': 'One per line, in any style:\n東ア-14a Circle name ¥1500 ★★★ #newbook\nDay 2 西め03b by 13:00\n企業1111 Acrylic stand', '选择文件': 'Choose File', '没写日期的算作': 'If no day is given, use',
  '没有找到摊位编号。': 'No booth codes found.', '已写入 {0} 条': 'Saved {0} {0|entry|entries}', '导入清单': 'Import List', '导入 {0} 条': 'Import {0} {0|Entry|Entries}', '共 {0} 条': '{0} in total', '新增 {0} 条': '{0} new', '与现有清单重复 {0} 条': '{0} already on your list', '图片 {0} 张': '{0} {0|photo|photos}', '其中 {0} 条的编号在当前展会地图中不存在，导入后需要手动修正。': '{0} {0|entry has a booth code that isn’t|entries have booth codes that aren’t} on this event’s map. Fix them after importing.',
  '重复的条目': 'Duplicates', '重复处理': 'Duplicates', '保留我的': 'Keep Mine', '用新的覆盖': 'Replace', '两条都留': 'Keep Both', '覆盖时保留你已标记的访问状态。': 'Replacing keeps the status you’ve already marked.', '…另 {0} 条': '…and {0} more',
  '分享二维码': 'Share QR code', '链接已复制': 'Link copied', '无法访问剪贴板，请改用「发送」或二维码': 'Can’t access the clipboard. Use Send or the QR code instead', '已保存': 'Saved', '导出与分享': 'Export & Share', '范围': 'What to share', '选中的 {0} 条': 'Selected ({0})', '当前筛选 {0} 条': 'Filtered ({0})', '全部 {0} 条': 'All ({0})', '没有可导出的条目。': 'Nothing to export.',
  '清单内容直接写在链接里，不经过任何服务器。包含编号、名称、优先级、商品、预算、标签和链接，不含图片和访问状态。': 'The list is stored in the link itself and never goes through a server. It includes codes, names, priorities, items, budgets, tags and links, but not photos or visit status.', '对方打开链接后没有反应时，把整段链接粘贴到「批量导入」即可。': 'If opening the link does nothing, paste the whole link into Import.', '同时包含备注': 'Include notes', '条目较多，二维码放不下，请用链接或文件分享。': 'The list is too long for a QR code. Share the link or a file instead.', '复制链接': 'Copy Link', 'CMMap 清单': 'CMMap list', '完整备份，包含图片、备注和访问状态，可在另一台设备上导入。': 'A full backup with photos, notes and visit status. You can import it on another device.', '文件没有保存成功': 'The file wasn’t saved', '保存清单文件': 'Save List File', '文件没有发送成功': 'The file wasn’t sent', '发送文件': 'Send File', '导出 CSV': 'Export CSV',

  // ── 定位 ──
  '当前位置': 'Current location', '当前位置：{0}': 'You are at {0}', '没有认出文字，换个角度再试': 'No text found. Try another angle', '识别失败': 'Recognition failed', '{0} · {1} · 误差约 {2} 米': '{0} · {1} · within about {2} m', '设为当前位置': 'Set as My Location', '附近看到的摊位编号': 'Booth codes you can see nearby', '这些编号彼此相距很远，请核对': 'These booths are far apart. Please check them', '没有认出本届地图中的编号': 'No booth codes from this event found', '已忽略相距较远的 {0}': 'Ignored because they’re far away: {0}', '输入一个即可；两三个更准，例如「東ア-14 ア15」': 'One is enough. Two or three are more accurate, e.g. 東ア-14 ア15', '拍摊位牌识别': 'Scan a Booth Sign', '也可以用手机相机的取字功能（iPhone 实况文本、Google Lens）拍摊位牌，把文字整段粘贴到这里，会自动找出编号。': 'You can also photograph booth signs with your phone’s text recognition (Live Text on iPhone, or Google Lens) and paste all the text here. The booth codes are picked out for you.',
  '其他方式': 'Other Ways', '点选你所在的位置': 'Tap where you are', '地图选点': 'Point on map', '已设为当前位置': 'Location set', '在地图上点选': 'Pick on Map', '室外 GPS': 'Outdoor GPS', '关闭 GPS': 'Turn Off GPS', '清除位置': 'Clear Location', '或选一个地标': 'Or choose a landmark', '选择…': 'Choose…', 'GPS 只在室外可信。进馆后位置不会自动更新，到摊位后点「已购 / 到访」会自动把位置移到该摊位。': 'GPS is only reliable outdoors. Inside the halls your location doesn’t update by itself. Tapping Bought or Visited at a booth moves it to that booth.', '现在位置：{0}': 'You are at: {0}',
  '可观察范围无效': 'The visible area is invalid', '这里在地图范围之外': 'That’s outside the map area',
  '这台设备不支持定位': 'This device doesn’t support location', '定位需要 HTTPS 环境': 'Location needs an HTTPS connection', 'GPS 显示你在{0}附近，室内精度不足，请用摊位编号校准': 'GPS puts you near {0}, but it isn’t accurate indoors. Set your location with a booth code', '馆': 'the halls', '展馆': 'Hall', '校准': 'Set Location', 'GPS 误差约 {0} 米，等待信号改善': 'GPS is only accurate to about {0} m. Waiting for a better signal', '你不在场馆范围内，定位已停止': 'You’re outside the map area. GPS has been turned off', '定位权限被拒绝，可在系统的应用设置中开启': 'Location access was denied. You can allow it in the system app settings', '定位权限被拒绝，可在浏览器设置中开启': 'Location access was denied. You can allow it in the browser settings', '暂时无法取得 GPS 信号': 'No GPS signal right now', 'GPS 位置': 'GPS location', '{0} 附近': 'Near {0}', '场馆周边': 'Around the venue',
  '无法读取这张图片': 'Couldn’t read this image', '图片压缩失败': 'Couldn’t compress the image',

  // ── 路线 ──
  '点选终点': 'Tap the end point', '点选起点': 'Tap the start point', '不限（在最后一站结束）': 'None (end at the last stop)', '当前位置（{0}）': 'Current location ({0})', '当前位置（未定位，按{0}计算）': 'Current location (not set, using {0})', '在地图上点选…': 'Pick on map…', '规划侧重': 'Plan by', '先去重要的': 'Priority', '均衡': 'Balanced', '少走路': 'Less Walking', '起点': 'Start', '终点': 'End', '出发时间': 'Leave at', '按现在时间': 'Now', '按开场 {0}': 'Opening, {0}', '最晚结束': 'Finish by', '留空则不限': 'Optional', '包含的优先级': 'Priorities to include', '默认停留': 'Time per stop', '分钟 / 摊，含排队': 'Minutes, including queues',
  '馆内人流': 'Crowds', '通畅': 'Light', '一般': 'Moderate', '拥挤': 'Heavy', '非常拥挤': 'Very heavy', '正在计算…': 'Working…', '规划 {0} 个未访问摊位': 'Plan {0} {0|Booth|Booths}', '当天没有未访问的摊位': 'Nothing left to visit on this day', '先在清单里添加摊位，或检查上方日期与优先级。': 'Add booths to your list first, or check the day and priorities above.', '通行条件': 'Access', '无台阶': 'step-free', '已启用 {0} 项': '{0} on', '无台阶路线': 'Step-free route', '避开楼梯与扶梯，改走电梯。电梯位置为约略值，请以现场标识为准。': 'Avoids stairs and escalators and uses elevators. Elevator positions are approximate, so follow the signs on site.',
  ' · {0} 到': ' · arrive {0}', ' · 剩 {0} 站': ' · {0} {0|stop|stops} left', '按当前通行条件找不到路线': 'No route with the current access settings', '结束导航': 'End navigation', '还没有定位，路线从默认起点算起。点此输入附近的摊位编号': 'Your location isn’t set, so the route starts from the default point. Tap to enter a booth code near you', '预计赶不上 {0} 的截止时间。': 'You’re likely to miss the {0} deadline.', '收起': 'Show Less', '展开全部 {0} 步': 'Show All {0} Steps', '已到达': 'Arrived', '收起设置': 'Hide Settings', '调整设置': 'Settings', '清除路线': 'Clear route', '共 {0} 站': '{0} {0|stop|stops}', '步行 {0}': '{0} on foot', '计算中': 'Working', '重新规划': 'Replan', '继续导航': 'Continue Navigation', '开始导航': 'Start Navigation', ' · 等待 {0}': ' · wait {0}', '可能赶不上 {0}': 'may miss {0}', '直接前往 {0}': 'Go straight to {0}', '没有排进路线': 'Not on the route',
  '按当前通行条件无法到达': 'can’t be reached with the current access settings', '赶不上截止时间': 'would miss its deadline', '超出结束时间': 'would end after your finish time', '没有位置': 'no location', '该块当天不设摊': 'block is closed on this day', '附近没有可走的通道': 'no walkway nearby', '规划线程异常': 'The planner stopped unexpectedly', '找不到起点，请先设置当前位置': 'No starting point. Set your location first', '起点附近没有可走的通道': 'There’s no walkway near the starting point', '没有可规划的摊位：编号无效或当天不设摊': 'Nothing to plan: the codes are invalid or closed on this day', '路线规划失败，请重试': 'Couldn’t plan the route. Try again', '这一站没有可用的位置': 'This stop has no location', '计划中的摊位都走完了': 'You’ve finished every stop on the plan', '已重新规划路线': 'Route updated', '已按新位置重新规划，下一站改为 {0}': 'Route updated for your new location. Next stop: {0}', '已按新通行条件重新规划，下一站改为 {0}': 'Route updated for the new access settings. Next stop: {0}', '有 {0} 站可能赶不上截止时间，已调整顺序': '{0} {0|stop|stops} may miss a deadline, so the order was changed', '比计划晚 {0}，已调整后续顺序': 'You’re {0} behind, so the remaining stops were reordered',
  '，在{0}旁': ' by {0}', '乘扶梯': 'Take the escalator', '乘电梯': 'Take the elevator', '沿坡道': 'Take the ramp', '走楼梯': 'Take the stairs', '{0}{1}到 {2}{3}': '{0} {1} to {2}{3}', '上': 'up', '下': 'down', '继续前行{0}': 'Continue{0}', '出发{0}': 'Set off{0}', '掉头': 'Turn around', '靠左前方': 'Bear left', '靠右前方': 'Bear right', '左转': 'Turn left', '右转': 'Turn right', '通过{0}': 'Go through {0}', '过人行横道，注意车辆': 'Use the crosswalk and watch for traffic', '，直行 {0}': ', go {0}', '到达 {0}': 'Arrive at {0}',

  // ── 更多 ──
  '数据包无法导入：{0}': 'Couldn’t import the map pack: {0}', '已导入 {0} {1}': 'Imported {0} {1}', '已有更新的版本 {0}，继续使用它': 'Version {0} is newer and stays in use', '展会地图': 'Event Map', '当前展会': 'Current event', '场馆': 'Venue', '展会': 'Event', '版本 {0}': 'Version {0}', '自行导入': 'imported', '联网更新': 'updated online', '移除 {0}': 'Remove {0}', '已移除，清单不受影响': 'Removed. Your list isn’t affected', '导入地图数据包': 'Import Map Pack',
  '步行速度': 'Walking speed', '慢': 'Slow', '普通': 'Normal', '快': 'Fast', '自动重新规划': 'Replan automatically', '偏离路线、进度落后或通行条件变化时调整后续顺序': 'Reorders the remaining stops when you leave the route, fall behind or change access settings', '导航时保持屏幕常亮': 'Keep screen on while navigating', '已标记 {0} 处不通': '{0} {0|place|places} marked as blocked', '全部清除': 'Clear All',
  '显示': 'Display', '语言 / Language': 'Language / 语言', '跟随系统': 'System', '自动': 'Auto', '配色': 'Appearance', '浅色': 'Light', '深色': 'Dark',
  '数据': 'Data', '清单与图片只保存在这台设备上，已用 {0}。': 'Your list and photos are stored only on this device, using {0}.', '清单与图片只保存在这台设备上。': 'Your list and photos are stored only on this device.', '应用与地图已缓存，断网可用。': 'The app and maps are saved for offline use.', '浏览器不会自动清理这些数据': 'The browser won’t clear this data automatically', '浏览器没有批准，建议添加到主屏幕并定期导出备份': 'The browser said no. Add the app to your Home Screen and export backups regularly', '防止浏览器自动清理': 'Keep Data from Being Cleared', '导出备份': 'Export Backup', '清理了 {0} 张不再使用的图片': 'Removed {0} unused {0|photo|photos}', '没有可清理的图片': 'No unused photos', '清理图片': 'Remove Unused Photos', '说明': 'About',
  '版本与更新': 'Updates', '已是最新版本': 'Up to date', '正在检查…': 'Checking…', '检查更新': 'Check for Updates', '新版本 {0}': 'Version {0} available', '更新内容': 'What’s new', '下载安装包（{0} MB）': 'Download APK ({0} MB)', '更新并重新载入': 'Update & Reload', '查看发布页': 'View Release', '下载完成后打开安装包即可覆盖安装，清单会保留。': 'Open the APK after downloading to install over this version. Your list is kept.', '清单会保留。': 'Your list is kept.', '网页版由所在网站更新，刷新后即可使用。': 'The web version is updated by its website. Reload to use it.', '新地图，版本 {0}': 'New map, version {0}', '下载中…': 'Downloading…', '自动检查更新': 'Check automatically', '联网时每天最多一次，只向 GitHub 查询版本号，不发送清单、位置等任何个人数据': 'At most once a day when online. Only asks GitHub for version numbers and never sends your list, location or other personal data', '项目主页与问题反馈': 'Project Page & Feedback',
  '无法读取许可文本，可在项目主页查看。': 'Couldn’t load the license text. See the project page.', '开源组件许可': 'Open-source licenses', '同人摊位 {0} 桌，企业摊位 {1} 个，地图版本 {2}。': '{0} circle tables, {1} corporate booths, map version {2}.', '，{0} 取得': ', retrieved {0}',
  '官方配置图为示意比例，桌位绝对位置误差约 2–5 米；块与编号的相对关系准确。': 'The official map isn’t to exact scale, so absolute table positions may be off by about 2–5 m. The order of blocks and numbers is accurate.', 'a / b 的左右方向按「编号递增」规律推定（a 靠近前一号，b 靠近后一号）。': 'Which side is a or b is inferred from the numbering (a is nearer the previous number, b the next).', '馆间通道、扶梯位置依据官方会场案内图与 OpenStreetMap 绘制，当日管制以现场工作人员指示为准。': 'Passages and escalators follow the official guide map and OpenStreetMap. Always follow staff directions on the day.',

  // ── 由 PDF 生成地图、声明 ──
  '（未生成地图）': ' (no map yet)',
  '布局规则': 'Layout rules',
  '由 PDF 在本机生成': 'made from a PDF on this device',
  '从官方 PDF 生成地图': 'Make a Map from the Official PDF',
  '声明、隐私、数据来源与许可': 'Notices, Privacy, Sources & Licenses',
  '非官方声明': 'Unofficial app',
  '地图精度': 'Accuracy',
  '现场安全': 'Safety on site',
  '隐私': 'Privacy',
  '名称与商标': 'Names and trademarks',
  '权利人联系与内容移除': 'Rights holders and removal requests',
  '声明与数据来源': 'Notices and sources',
  '在项目主页提交': 'Open an issue on the project page',
  '这场展会还没有地图。': 'This event has no map yet.',
  '数据来源': 'Data sources',
  '建筑、道路等底图数据 © OpenStreetMap contributors，依 ODbL 1.0 提供。': 'Buildings, roads and other base map data © OpenStreetMap contributors, available under ODbL 1.0.',
  '软件许可': 'Software license',
  'CMMap 自己编写的代码与内容以 MIT 许可发布；地图数据、第三方组件与第三方名称不在其内，各依自己的许可。': 'Code and content written for CMMap are released under the MIT license. Map data, third-party components and third-party names are not covered and keep their own terms.',
  '示例展会，内容均为虚构': 'Sample event, entirely fictional',
  '{0}：还没有地图': '{0}: no map yet', '还没有地图': 'No map yet',
  '导入官方 PDF': 'Import official PDF',
  '已切换到「{0}」': 'Switched to “{0}”',
  '这场展会还没有地图。清单可以先导入，生成地图后就会显示位置。': 'This event has no map yet. You can import the list now, and booths will appear once the map is made.',
  '这场展会还没有地图，无法核对编号。': 'This event has no map yet, so codes can’t be checked.',
  '先生成地图': 'Make the map first',
  '{0} · 生成地图后显示位置': '{0} · shown on the map once it’s made',
  '支持自由文字、带表头的 CSV / TSV、社团目录网站导出的 CSV、CMMap 清单文件和分享链接。': 'Accepts free text, CSV / TSV with a header row, CSV exported from circle catalog sites, CMMap list files and share links.',
  '布局规则无法读取': 'Couldn’t read the layout rules',
  '正在读取 PDF…': 'Reading PDF…',
  '「{0}」与所需的文件对不上。确认无误的话，请点对应文件右侧的「选择」': '“{0}” doesn’t match any file needed here. If it’s the right one, tap Choose next to that file',
  '这是地图数据包，已直接安装，可在「更多」里切换': 'That was a finished map pack. It’s installed, and you can switch to it under More',
  '正在生成地图…': 'Making the map…',
  '正在生成 {0}（{1} / {2}）': 'Making {0} ({1} / {2})',
  '没有生成地图：图面与布局规则对不上，现有数据没有改动。': 'No map was made: the drawing doesn’t match the layout rules. Nothing was changed.',
  '地图已生成：同人 {0} 桌，企业 {1} 个': 'Map ready: {0} circle tables, {1} corporate booths',
  '生成地图': 'Make Map',
  '先从主办方网站下载配置图 PDF，再在这里选择。地图在这台设备上生成，PDF 不会上传，也不会保存。': 'Download the floor plan PDF from the organizer’s website, then choose it here. The map is made on this device. The PDF is never uploaded or stored.',
  '还没有布局规则，请先载入地图工程文件。': 'No layout rules yet. Load a map project file first.',
  '已选择，版本一致': 'Chosen, same version',
  '已选择，但与规则编写时的版本不同': 'Chosen, but not the version these rules were written for',
  '到官方网站下载': 'Download from the official site',
  '更换': 'Change',
  '选择': 'Choose',
  '一次选择多份 PDF': 'Choose Several PDFs',
  '还缺 {0}。现在也能生成，但缺少的部分不会出现在地图上。': 'Still missing {0}. You can go ahead, but those halls won’t be on the map.',
  '主办方可能更新过图面。生成后请抽查几个摊位的位置与编号。': 'The organizer may have updated the drawing. Check a few booths once the map is made.',
  '这场展会已有地图，但布局规则有更新，重新生成会替换它。': 'This event already has a map, but the layout rules are newer. Making it again replaces it.',
  '这场展会已有地图，重新生成会替换它。': 'This event already has a map. Making it again replaces it.',
  '清单不受影响。': ' Your list isn’t affected.',
  '请只使用你有权使用的 PDF，生成的地图仅供个人参考。其他展会可以用地图编辑器制作工程文件，再在这里载入。': 'Only use PDFs you’re allowed to use. The map is for your own reference. For other events, make a project file with the map editor and load it here.',
  '载入地图工程文件': 'Load Map Project File',
  '「{0}」不是 PDF 文件': '“{0}” isn’t a PDF file',
  '地图没有生成成功': 'The map couldn’t be made',
  '这台设备无法读取 PDF。请更新系统 WebView 或浏览器后重试': 'This device can’t read the PDF. Update Android System WebView or your browser and try again.', '「{0}」无法读取，文件可能已损坏或设有密码': 'Couldn’t read “{0}”. It may be damaged or password-protected',
  '没有从 PDF 里读出任何摊位': 'No booths were found in the PDF',
  '不是 CMMap 场馆包、展会包或地图工程': 'Not a CMMap venue pack, event pack or map project',
  '地图工程不完整，无法使用': 'The map project is incomplete and can’t be used',
  '桌位编号与坐标由你导入的官方配置图 PDF 在本机读出，块内编号已逐一校验连续性。': 'Table numbers and positions were read on this device from the official PDF you imported, and numbering within each block was checked.',
  '这是用来演示功能的虚构展会：编号、摊位、入场口和规定都不是真的，请不要按它安排行程。': 'This is a fictional event for trying out the app. Its codes, booths, entrances and rules aren’t real, so don’t plan a trip around it.',
  '真实展会的地图由你在本机导入官方 PDF 生成，见「更多 → 从官方 PDF 生成地图」。': 'Maps for real events are made on your device from the official PDF: More → Make a Map from the Official PDF.',

  // ── 错误 ──
  '文件不是有效的 JSON': 'The file isn’t valid JSON', '缺少所需的场馆包「{0}」，请先导入场馆包': 'The venue pack “{0}” is needed. Import it first', '保存失败：浏览器存储不可用或空间不足': 'Couldn’t save: storage is unavailable or full', '没有可用的展会地图包': 'No event map pack available', '「{0}」无法载入，已改用内置地图。可在「更多」里移除它': '“{0}” couldn’t be loaded, so the built-in map is in use. You can remove it under More', '找不到展会包 {0}': 'Event pack {0} not found', '缺少场馆包 {0}': 'Venue pack {0} is missing', '场馆包版本过旧：展会地图需要 {0} 或更新，当前为 {1}': 'The venue pack is too old: the event map needs {0} or later, but this is {1}', '已删除「{0}」': 'Deleted “{0}”', '已删除 {0} 条': 'Deleted {0} {0|entry|entries}',
  '连接不上 GitHub，请稍后再试': 'Couldn’t reach GitHub. Try again later', '当前没有网络，离线功能不受影响': 'You’re offline. Everything else still works', 'GitHub 暂时限制了查询次数，请稍后再试': 'GitHub is limiting requests. Try again later', 'GitHub 返回 {0}，请稍后再试': 'GitHub returned {0}. Try again later', 'GitHub 返回了无法识别的内容': 'GitHub returned something unexpected', '有更新：{0}': 'Update available: {0}', '仓库里没有这个文件': 'The file isn’t in the repository', '下载的文件不完整，请重试': 'The download is incomplete. Try again', '数据包无法使用：{0}': 'The map pack can’t be used: {0}', '已下载 {0}': 'Downloaded {0}', '{0} 已更新': '{0} updated',
  '文件解压后过大': 'The file is too large once unpacked', '压缩包里没有 list.json，不是 CMMap 清单': 'No list.json in the archive, so it isn’t a CMMap list', '文件内容不是有效的清单': 'The file isn’t a valid list', '不是 CMMap 清单文件': 'Not a CMMap list file', '清单格式版本 {0} 不受支持，请更新应用': 'List format {0} isn’t supported. Update the app', '分享码版本不受支持': 'This share code version isn’t supported', '分享码不完整或已损坏': 'The share code is incomplete or damaged',
  '{0}{1} 块在第 {2} 日不设摊': 'Block {0}{1} is closed on day {2}', '{0} 在配置图上标为柱位或无摊位': '{0} is a pillar or has no booth on the official map', '缺少通行网络': 'The walking network is missing', '节点 {0} 无效': 'Node {0} is invalid', '边 {0} 引用了不存在的节点': 'Edge {0} refers to a missing node', 'portal {0} 指向不存在的节点': 'Portal {0} points to a missing node', '不是 CMMap 场馆包': 'Not a CMMap venue pack', '不支持的场馆包格式版本：{0}': 'Unsupported venue pack format: {0}', '缺少 id 或 version': 'id or version is missing', '缺少地理配准': 'The georeference is missing', '没有定义楼层': 'No floors defined', '空间 {0} 的楼层 {1} 未定义': 'Space {0} uses undefined floor {1}', '空间 {0} 的轮廓无效': 'Space {0} has an invalid outline', '3D 部件 {0} 无效': '3D part {0} is invalid', '场馆路网': 'Venue network', '不是 CMMap 展会包': 'Not a CMMap event pack', '不支持的展会包格式版本：{0}': 'Unsupported event pack format: {0}', '没有定义展会日': 'No event days defined', '缺少桌位数据': 'Table data is missing', '桌位列 {0} 长度不一致': 'Table column {0} has the wrong length', '桌位列 {0} 含无效数值': 'Table column {0} has invalid values', '桌位 {0} 的块不存在': 'Table {0} refers to a missing block', '桌位 {0} 的馆不存在': 'Table {0} refers to a missing hall', '编号重复：{0}': 'Duplicate code: {0}', '{0}{1} 缺少编号 {2}': '{0}{1} is missing number {2}', '{0}{1} 没有桌位': '{0}{1} has no tables', '空间 {0} 没有楼层': 'Space {0} has no floor', '企业摊位 {0} 数据无效': 'Corporate booth {0} has invalid data', '展会路网': 'Event network', '需要场馆包 {0}，当前为 {1}': 'Needs venue pack {0}, but this is {1}', '场馆包版本过旧：需要 ≥ {0}': 'The venue pack is too old: {0} or later is needed', '场馆包中没有 portal「{0}」': 'The venue pack has no portal “{0}”', '场馆包中没有空间「{0}」': 'The venue pack has no space “{0}”',
});
