# 社区个人工作资料管理

一个跑在自己电脑上的社区工作台账工具。不用联网、不用注册账号，数据全部存在本机一个文件夹里。

九个模块把日常的活串成一条线：**记下来 → 盯得住 → 交得出**。

![场所台账](docs/screenshots/places.png)

## 为什么做这个

社区工作有个绕不开的麻烦：同一件事要记三遍——本子上记一遍，Excel 里抄一遍，写月报时再翻一遍。场所巡查的到期日靠脑子记，隐患整改跟到一半就断了，居民信息散在好几个表里。

这个软件把这些收进一个地方，并且让数据自己往前走一步：

- 待办勾了完成，工作记录里自动多一条，月底写总结直接翻这里；
- 场所设了巡查周期，下次该哪天去自动算，逾期标红；
- 巡查写了问题，自动进「待整改」，一直跟到「已复查」；
- 人口和走访打通，点一个人的「走访」就能看到记录。

## 功能

| 模块 | 能记什么 |
|---|---|
| **待办事项** | 一句话记一件事，可设期限和优先级。按「已逾期 / 以后 / 未设日期」自动分组，逾期标红。勾完成自动生成一条工作记录。 |
| **工作记录** | 按天记「做了什么」和「思考」，支持日 / 周 / 月 / 年视图。可导出，也可一键复制成文本，拿去让 AI 改周报。 |
| **场所台账** | 九小场所底数：招牌名、实际经营地、执照信息、法人、电话、类型。每家单独设巡查周期（1 / 2 / 3 / 6 个月或不提醒），自动算下次应巡查日。 |
| **人口台账** | 记到小区 / 楼栋 / 房号。住址与户籍地址分两栏，身份证在列表自动脱敏、导出也脱敏，特殊人群打标签，每行可直接查看该居民的走访记录。 |
| **巡查记录** | 现场检查的完整记录加照片。发现的问题进入「待整改 → 已整改 → 已复查」闭环，可设整改期限、自动算逾期天数。 |
| **走访记录** | 特殊人群的帮扶与安全宣传、企业的走访与政策宣传。类型之外还有「走访类别」可自由填写并作为筛选条件，支持 Excel 批量导入。 |
| **统计** | 各模块汇总，含隐患台账（按逾期 / 待整改 / 已闭环排序）。写月报直接取数。 |
| **备份** | 每次启动自动备份保留最近 5 份，另有每周存档。可完整备份（含照片）、可设启动密码。 |
| **关于软件** | 版本与功能说明。 |

### 几个界面

| 巡查记录 | 走访记录 |
|---|---|
| ![巡查记录](docs/screenshots/records.png) | ![走访记录](docs/screenshots/visits.png) |

| 人口台账 | 统计 |
|---|---|
| ![人口台账](docs/screenshots/population.png) | ![统计](docs/screenshots/stats.png) |

## 下载

不想装 Node.js 的话，直接到 [Releases](https://github.com/muhuchan/muhuchan-jiuxiao-ledger/releases) 下载打好的 exe：

- **安装版**：走一遍安装向导，装完桌面有图标，以后从开始菜单打开；
- **免安装版**：双击就能用，适合放 U 盘里或临时试用。

两个都是 64 位 Windows 程序。因为没有购买代码签名证书，首次运行时 Windows 可能弹「Windows 已保护你的电脑」，点「更多信息」→「仍要运行」即可，之后不再提示。

## 开始使用

需要 Node.js 18 以上。

```bash
cd app
npm install
npm start
```

首次启动会弹窗问你数据目录放哪，默认给的是「我的文档 / 社区台账」，随便改，之后可以在「备份」页换位置。数据目录和程序是分开的，重装程序不影响数据；路径记在用户配置里，所以已经装过的电脑不受默认值影响。

### 打包成 exe

```bash
cd app
npm run dist        # 安装版 + 免安装版，并自动同步到发布目录
npm run dist:dir    # 只出解包目录，调试用
```

产物在 `app/build/out/`。**打包产物不进仓库**，发布走 GitHub Releases。

### 发版（打包 → 归档 → 改说明，一条命令）

```bash
cd app
npm run release     # 打包，然后同步归档、重打源码包、改写四份说明
npm run sync        # 只同步，不重新打包（包已经在 build/out 里）
```

同步脚本是 `app/build/sync-archive.js`，它按 `app/build/release/<日期>.md` 这份更新说明干活：

```markdown
# 2026-12-14 -1214

## 摘要
一句话概括这一版（会填进「安装前请先看这个.txt」的抬头和「另一台电脑怎么升级」）

## 要点
- 一条一行，会变成 ★ 那一段、备注里的版本块、asar 说明里的「本次改动」

## 正文
「本次更新说明.txt」的全文，随便写多长
```

跑完它会：把 exe 复制到发布目录并加 `-1214` 后缀 → 上一版自动挪进「旧版本-xxx / 历史版本-xxx」→ 重打 `源码包-2026-1214.zip` → 改写四份说明里的版本号、日期、exe 名、★ 改动段 → 逐文件比对 md5 → 在 `build/out/upload/` 里生成英文名的上传副本。

归档目录是「exe 和说明文档的分发文件夹」，跟代码仓库是两回事。默认值写在本机，换机器用环境变量 `LEDGER_ARCHIVE` 指过去（或改 `app/build/release/state.json`）。目录不存在时脚本只警告、不影响打包。

同一天发第二版，更新说明写成 `2026-1214b.md`（后缀自动带字母），旧的那版会归档成 `旧版本-1214`。

### 发布到 GitHub Releases

完整流程（含这次踩过的三个坑）整理在 [docs/发布流程.md](docs/发布流程.md)，下面是精简版。

exe 进不了仓库（`.gitignore` 挡着 `*.exe`），要走 Release 附件：

```bash
git tag -a v1.0.0 -m "v1.0.0"
git push origin v1.0.0
```

然后打开 [新建 Release](https://github.com/muhuchan/muhuchan-jiuxiao-ledger/releases/new)，选同一个标签，把 `app/build/out/upload/` 里两个英文名文件拖进附件区，点 Publish。

**为什么不能直接传中文名**：GitHub 的附件名只接受 ASCII 字符，上传时会把非 ASCII 部分整个替换成 `-`。`社区个人工作资料管理-安装版-1.0.0.exe` 传上去会变成 `-.-1.0.0.exe`，两个包变成同一个名字，下载的人分不清。所以 `make-upload-assets.js` 会另外复制一份英文名的：

```
community-ledger-1.0.0-setup-x64.exe      安装版
community-ledger-1.0.0-portable-x64.exe   免安装版
```

本地 `build/out` 里和归档目录里仍是中文名，只有 GitHub 上那份是英文名。

发完跑一下校验：

```bash
cd app
node build/check-release.js          # 校验 package.json 对应的标签
node build/check-release.js v1.0.0   # 或指定标签
```

它核对四件事：Release 是不是还停在草稿、附件齐不齐（会抓出「本地有但没传上去」）、下载链接通不通、远程字节数与本地是否一致。全通过退出码 0。

剩下一件事只能人来点：下载一份，双击看窗口出不出来。

## 数据长什么样

全部是纯 JSON，一个模块一个文件，出问题时能直接用记事本打开看：

| 文件 | 内容 |
|---|---|
| `data.json` | 场所（places）与巡查记录（records） |
| `population.json` | 人口（people） |
| `worklogs.json` | 工作记录（logs） |
| `todos.json` | 待办（todos） |
| `visits.json` | 走访（visits） |
| `settings.json` | 启动密码的哈希与盐 |
| `photos/年-月/` | 照片本体，与记录分开存 |

数据结构有版本号（当前 `SCHEMA_VERSION = 2`）。如果数据版本高于程序支持的版本，程序自动进入**只读模式**，不会把数据写坏。照片从 v2 起改为独立文件，之前是内嵌 base64。

## 测试

```bash
cd app
npm test            # 存储层 30 条
npm run test:ui     # 界面端到端 18 条
npm run test:real   # 真实数据 16 条
npm run test:due    # 到期提醒 58 条
npm run test:fix    # 隐患闭环 96 条
npm run test:merge  # 综合功能 125 条
npm run test:hukou  # 户籍地址 41 条
npm run test:visit  # 走访记录 114 条
```

另有 `test/qa-*.js` 六个独立验收脚本，外加 `qa-perf.js` 性能观察脚本（只打耗时，不断言）。全部合计 819 条断言。

跑打包版：`LEDGER_BIN="build/out/win-unpacked/社区个人工作资料管理.exe" npm run test:merge`

## 目录结构

```
.
├─ app/
│  ├─ main.js            主进程：窗口、IPC、照片协议、备份
│  ├─ preload.js         contextBridge 暴露的接口
│  ├─ store.js           存储层：读写、版本保护、照片迁移、备份导出
│  ├─ renderer/
│  │  └─ index.html      全部界面与业务逻辑（原生 JS，无框架）
│  ├─ vendor/            SheetJS（Excel 导入导出）
│  ├─ build/             打包、图标、示例数据脚本
│  └─ test/              各套测试
├─ docs/screenshots/     README 用图
└─ 台账客户端_使用说明.md  给使用者的完整说明
```

## 隐私与数据

**这个仓库里没有任何真实居民数据。**

- `app/build/seed-demo.js` 是生成演示数据的脚本，人名、地址、情况描述全部虚构；
- 演示用的电话号码统一为 `138 0000 000X`，座机为 `023-8888 000X`；
- 演示身份证的地区码用 `500199`（不存在的区县代码），生日段保留以便年龄显示合理，校验位按 GB 11643 算法生成；
- `.gitignore` 已排除数据目录、备份、照片、`settings.json`（含密码哈希）与所有 `.json.bak`。

如果你要拿这个软件做真实台账，请注意：居民身份证、住址、健康状况属于敏感个人信息，数据文件不要放进任何同步盘或代码仓库。

## 第三方组件

| 组件 | 用途 | 许可 |
|---|---|---|
| [Electron](https://www.electronjs.org/) | 桌面容器 | MIT |
| [SheetJS (xlsx)](https://sheetjs.com/) | Excel / CSV 导入导出 | Apache-2.0 |
| [electron-builder](https://www.electron.build/) | 打包 | MIT |

## 许可

[MIT](LICENSE)
