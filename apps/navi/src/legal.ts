/** 中、英、日三语的声明与隐私说明。与根目录的 DISCLAIMER.md、PRIVACY.md 内容一致，修改时一起改（tools/test/legal.test.ts 会核对） */
export type LegalLang = 'zh' | 'en' | 'ja';
export const LEGAL_LANGS: { id: LegalLang; name: string; tag: string }[] = [{ id: 'zh', name: '中文', tag: 'zh-CN' }, { id: 'en', name: 'English', tag: 'en' }, { id: 'ja', name: '日本語', tag: 'ja' }];

export const LEGAL: Record<LegalLang, { unofficial: string; accuracy: string; safety: string; marks: string; privacy: string; contact: string }> = {
  zh: {
    unofficial: 'CMMap 是个人制作的非官方开源软件，与任何展会主办方、场馆、社团或企业均无隶属、合作、赞助或授权关系。请勿就本软件向他们咨询。',
    accuracy: '地图、编号与路线由程序自动读取或推算，可能有误、遗漏或已经过时。请以主办方的最新公告、现场标识与工作人员的指示为准。',
    safety: '路线不会反映现场的管制、排队与拥挤。遇到紧急情况请按疏散标识与工作人员的指引行动，不要依赖本软件；行走时请不要盯着屏幕。',
    marks: '展会、场馆与企业的名称仅用于说明地图对应的对象。相关名称与商标归各自权利人所有，例如「コミックマーケット」「コミケット」「コミケ」是有限会社コミケット的商标。',
    privacy: '清单、图片、位置和导入的官方图（PDF 或图片）都只在这台设备上处理，不会上传。没有账号、广告或统计。只有检查更新会联网：向 GitHub 查询公开的版本号，GitHub 会像处理普通网页访问一样看到你的 IP 地址；可以关闭。',
    contact: '权利人如认为项目内容侵犯了自己的权利，请在项目主页提交 Issue，说明涉及的内容。核实后会尽快更正或移除。',
  },
  en: {
    unofficial: 'CMMap is unofficial, open-source software made by an individual. It is not affiliated with, sponsored by or endorsed by any event organizer, venue, circle or company. Please do not contact them about this app.',
    accuracy: 'Maps, booth numbers and routes are read or calculated automatically and may be wrong, incomplete or out of date. The organizer’s latest announcements, on-site signs and staff always take priority.',
    safety: 'Routes do not reflect on-site restrictions, queues or crowding. In an emergency, follow evacuation signs and staff, not this app. Please do not look at the screen while walking.',
    marks: 'Names of events, venues and companies are used only to say what a map refers to. All names and trademarks belong to their owners; for example, コミックマーケット, コミケット and コミケ are trademarks of Comiket Inc. (有限会社コミケット).',
    privacy: 'Your list, images, position and imported official plans (PDFs or images) are processed only on this device and are never uploaded. There are no accounts, ads or analytics. The app goes online only to check for updates: it asks GitHub for public version numbers, and GitHub sees your IP address as with any website. You can turn this off.',
    contact: 'If you own rights in something in this project and believe they are infringed, please open an issue on the project page and say what it concerns. Once confirmed, it will be corrected or removed promptly.',
  },
  ja: {
    unofficial: 'CMMap は個人が制作した非公式のオープンソースソフトウェアです。イベント主催者、会場、サークル、企業とは一切関係がなく、提携・後援・許諾も受けていません。本ソフトウェアについて各主催者等へ問い合わせることはご遠慮ください。',
    accuracy: '地図・配置番号・経路は自動で読み取り、または計算したもので、誤り、漏れ、古い情報を含むことがあります。主催者の最新の告知、現地の表示、スタッフの指示を必ず優先してください。',
    safety: '経路には当日の規制、待機列、混雑は反映されません。緊急時は本アプリに頼らず、避難誘導の表示とスタッフの指示に従ってください。歩きながらの画面操作はおやめください。',
    marks: 'イベント、会場、企業の名称は、地図の対象を示すためにのみ使用しています。名称および商標は各権利者に帰属します。例えば「コミックマーケット」「コミケット」「コミケ」は有限会社コミケットの商標です。',
    privacy: 'リスト、画像、位置情報、読み込んだ公式配置図（PDF・画像）はこの端末内だけで処理し、送信しません。アカウント、広告、アクセス解析はありません。通信するのは更新の確認のみで、GitHub に公開中のバージョン番号を問い合わせます。その際、通常のウェブ閲覧と同様に IP アドレスが GitHub に伝わります。この機能はオフにできます。',
    contact: '本プロジェクトの内容がご自身の権利を侵害しているとお考えの権利者の方は、プロジェクトページの Issue で対象箇所をお知らせください。確認のうえ、速やかに訂正または削除します。',
  },
};
