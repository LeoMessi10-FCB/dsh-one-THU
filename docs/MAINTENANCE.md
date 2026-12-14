# 测试、升级与发布

[首页](../README.md) · [接口约定](INTEGRATION.md) · [更新记录](CHANGELOG.md)

## 复现

在 Windows、Chrome、Python 3.10+ 和匹配版本的 DSH 环境中，从根目录依次运行。

```powershell
npm ci
npm run typecheck
npm test
npm pack
npm run smoke
npm run chat
```

`npm test` 先构建再串行运行测试。`npm pack` 会重新构建并生成 `dsh-one-thu-0.1.0.tgz`。`smoke` 和 `chat` 读取与 `package.json` 当前版本对应的压缩包。修改源码后务必重新打包。如果 DSH 不在 Node 旁的全局包目录，把 `DSH_BIN` 设为当前 DSH 的 `lib/bin.js` 绝对路径。测试会检查版本。

| 检查 | 使用真实代码的部分 | 隔离或模拟的部分 |
| --- | --- | --- |
| `tests/courses.test.mjs` | Chrome、NextTHUxk 数据层、GET/POST 解析、候补授权、改志愿回查 | 浏览器离线，教务响应由路由夹具提供 |
| `tests/cli.test.mjs` | 四个打包助手、无登录态退出、遗留目录保护、提交重试检查 | 临时用户目录，无学校账号 |
| `tests/core.test.mjs` | 目标校验、单次确认、过期、拒绝、取消、结果筛选、部分失败 | 教务及预约读写结果由测试替身提供 |
| `tests/campus.test.mjs` | 周课表、撞课、七天合并、作业去重来源、余额恢复、空教室、字段过滤 | 使用本地构造的 CLI 数据 |
| `npm run smoke` | 包解压、真实 DSH Web 冷启动、三个工具、七个入口、未登录路由、深浅主题和窄屏 | 隔离 Profile。仅在已验证实际加载后模拟界面业务数据和确认回执 |
| `npm run chat` | DSH 对话、工具目录、查询、行动调用、真实确认卡与拒绝回执 | 回环地址上的模拟模型，临时插件副本的活动室脚本只返回测试草稿和预演，拒绝写入 |

测试产物位于 `.smoke`，不要将临时 Profile、带认证参数的 URL 或测试日志打包。用于文档的图片只选无真实凭据、真实订单或学生信息的截图。常规测试不依赖 OneTHU 的个人登录状态，也不触发校方写入。

## 0.1.0 已验证范围

- Windows，Node.js 26.13.1，DeepSeek Harness 0.2.2-rc.5，系统 Chrome。
- TypeScript 检查、17 个离线测试、安装包冷启动、模拟模型对话、删除拒绝和面板预览确认。
- 本机 Web Profile 链接加载，合并配置识别 `one-thu`。本机从提供的 OneTHU 项目构建了独立 CLI，并用临时用户目录验证未登录时返回需要校园会话。
- 尚未使用校园账户验证实时余量、线上选课、退选、场馆订单、课程数据和余额。模型实际如何选择工具也取决于所配置的模型、对话上下文及工具权限。

## 本人在线验收

1. 先在空对话中检查连接，确认界面与工具可见。登录必须在可信校方页面或本机 CLI 中进行。
2. 对照学校网页检查一门课程的学期、课序、余量、志愿、时间与已选状态。核对周课表中的未定时间和单双周。
3. 对照目标日期检查每个预约系统的空闲、房间人数、记录编号、抽签状态与支付期限。
4. 用本人有权查看的课程、作业、公告、课件和日程核对来源，特意检查未配置雨课堂、OJ 缓存过期、网络错误。确认卡号与登录态不出现在结果里。
5. 选择目标并预览，先验证「拒绝」或「返回」后无写入。仅在确有业务需要且本人确认时提交。核对学校记录。不要为了测试创建真实订单或删除个人数据。
6. 复查断网、取消及超时信息，未知结果应引导核对记录，不得重复提交。

## 版本维护

- 更新 DSH 时，核对其本机 `dsh-doc/references/host-plugin.md`、`ui-plugin.md`、实际工具注册、`approval.request` 决策值、Fetch 所有者权限、客户端插槽和模块加载器。修改引擎版本后重新运行打包与冷启动测试。
- 更新学校接口时，从可信版本更新 `vendor` 的最小文件集并核对 [NOTICE](../NOTICE.md)。检查表单字段、成功与拒绝回执、校方时间、订单编号以及所有提交重试逻辑。`periods.js` 只保存时间映射。不要直接手改 `dist`。
- 更新 OneTHU 时，先对照 `packages/sdk/src/catalog.json` 和 `learn.ts` 核对命令、字段与只读性质。用 `npm run setup:onethu` 单独重建。不要将 OneTHU 源码或用户资料并入插件。
- 增加工具时，同步更新 `dsh-plugin.naming.json`、Zod 输入、Host 执行函数、提示、面板调用、离线测试和本目录的接口说明。对写操作补齐拒绝、重放、过期、目标变化和歧义结果用例。
- 本地命名检查通过，公开登记表检索时未发现同名坐标。命名检查不等于注册。当前版本仅面向本地安装。

## 打包前

```powershell
git diff --check
npm pack --dry-run
tar -tzf .\dsh-one-thu-0.1.0.tgz
Get-FileHash .\dsh-one-thu-0.1.0.tgz -Algorithm SHA256
```

核对压缩包包含 Host、客户端、适配器、清单、本地化、图标、指南和第三方许可。不得含个人目录、真实接口回包、绝对机器路径配置、`.smoke`、`.local`、`references` 或私有凭据。同步更新版本号、变更记录、安装命令和截图。对外发布前单独核对上游许可、坐标和平台兼容性。
