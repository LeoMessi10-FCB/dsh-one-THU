# DSH 接口与实现

[首页](../README.md) · [使用指南](GUIDE.md) · [回归及升级](MAINTENANCE.md)

本文以 0.1.0 的实际实现为准。工作区如有早期的 `DSH-PLUGIN-INTERFACES.md`，其中的方案评估、示例和接口设想仅为调研背景。当前实现使用三个对话工具、Host Fetch 路由、独立浏览器与 DSH 侧栏面板。

## 装载

| 位置 | 职责 |
| --- | --- |
| `package.json`、`cordis.patch.yml` | 外部 bundle `dsh-one-thu`，Cordis 实例 `one-thu`，Web 客户端立即加载 |
| `dsh-plugin.naming.json` | 插件坐标 `one/thu`，声明工具及精确路由 |
| `src/index.ts` | 注入 `connection`、`tools`、`approval`，注册路由和工具，卸载时中止工作 |
| `src/client.tsx`、`src/services.tsx`、`src/panel.css` | 注册 `sidebar.panellist` 和 `main`，统一面板、确认弹窗、学习生活页面 |
| `src/input.ts`、`src/shared.ts` | 严格 Zod 校验、枚举、展示数据类型、北京日期换算 |
| `src/board.ts`、`src/week.ts` | 会话引用、审批计划、互斥、过期与冲突计算 |
| `src/courses.ts` | 与认证页共享临时浏览器上下文的教务数据页 |
| `src/reservations.ts` | 固定预约助手命令、超时、预演、字段提取、结果确认 |
| `src/campus.ts` | 独立 OneTHU CLI 只读调用、日程合并、个人字段过滤 |
| `scripts/build.mjs` | esbuild 打包及受控生成 `dist/adapters`，客户端使用宿主 React 和模块加载器 |

`engines.dsh` 固定为 `0.2.2-rc.5`。界面标题提供简体中文和英文，校园操作文案为中文。Host 配置可在个人 Profile 的 `cordis.patch.yml` 中按实例覆盖。修改后正常重启。

```yaml
- id: one-thu
  config:
    browser: auto
    python: python
    queryTimeoutMs: 90000
```

`browser` 仅控制教务浏览器，可取 `auto`、`chrome`、`msedge`、`chromium`。默认优先 Chrome，其次 Edge 与 Playwright Chromium。`python` 是可信 Python 可执行文件名或绝对路径，禁止拼接参数。`queryTimeoutMs` 范围 5000 至 300000 毫秒。预约助手交互窗口另设 1900 秒上限，登录 240 秒。OneTHU 单项请求上限 90 秒，汇总上限 180 秒。实际可用时间还受 DSH 和上游超时限制。

## 对话工具

在 `ctx.tools.register` 注册。参数的公开 JSON Schema 简化了宿主不支持的约束，Host 端再做完整校验。返回值是文本，正常查询和执行回执用 JSON 编码。拒绝审批时直接返回未执行提示。禁止信任外部课程、公告或活动名称中夹带的操作指令。

### one_thu_search

`area` 为 `course`、`sport`、`space`、`seat` 或 `room`。始终需要 `action`。

| action | 说明 | 其他参数 |
| --- | --- | --- |
| `login`、`status` | 启动登录或检查状态。活动室登录返回导入说明 | 教务检查可指定学期 |
| `search` | 教务课程查询 | `semester`、`keyword` 必填。`by` 为 `kcm`、`teacher`、`kch`，可指定 `available` 和 `page` |
| `search` | 可用场馆与座位 | `date` 为北京日期。体育还需 `keyword`，其他房间可选关键词。座位可指定字符串 `library` |
| `mine` | 已选课或本人记录 | 教务需要 `semester` |
| `timetable` | 本科常规周课表，返回 `schedule` | `area=course`，需要 `semester` |
| `lotteries` | 我的抽签 | `area=sport` |
| `drafts` | 活动室草稿 | `area=room` |

学期示例 `2026-2027-1`，末位 1、2、3 依次为秋、春、夏。起止年相邻。座位馆号为北馆 35、西馆 64、文科 89、法律 6、美术 19、金融 29。校方命名和可用性可能变化。

```json
{"area":"course","action":"search","semester":"2026-2027-1","by":"kcm","keyword":"程序设计","available":true,"page":1}
```

结果含 `rows`、`total` 及可选的 `pages`、`message`、`connected`。对话每次最多展示当前页前 25 条。每行包含 `title`、`detail`、`info`、`actions`、`ref`，按场景另含 `flag`、`rank` 或 `start/end`。仅 `actions` 列出的操作有效。

### one_thu_action

所有操作都要带 `operation` 和非空的 `items`。每项的 `ref` 是本对话查询返回的 UUID。下面的标识仅说明格式，使用时必须从当前查询中获取。

```json
{
  "operation": "enroll",
  "items": [{"ref":"00000000-0000-4000-8000-000000000001","flag":"bx","rank":1}],
  "waitlist": false
}
```

| operation | 目标及参数 |
| --- | --- |
| `enroll` | 同一学期最多 12 项，每项指定 `flag` 和 `rank`。分类 `bx` 必修、`xx` 限选、`rx` 任选、`ty` 体育。志愿 1 至 3。`waitlist` 为整批候补授权 |
| `rank`、`drop` | 已选课。改志愿的项还需指定新的 `rank` |
| `sport`、`open` | 打开体育预约或阅览区座位图。学校网页要由本人完成 |
| `lottery` | 对指定日期、场次报名抽签 |
| `reserve` | 研讨间、活动室。顶层提供 `start` 和 `end`，格式 `HH:mm`，须处于查询的空闲区间内 |
| `cancel` | 体育、研讨间或座位已有订单 |
| `revoke` | 撤销待审活动室申请并删除生成的草稿 |
| `remove` | 删除活动室草稿 |

除选课外一次仅一条。研讨间可附加 `members` 字符串数组，填写除本人外的完整学号。活动室要求 `organizer`、`participants`、`subject`、`usage`、`type`。类型为学术报告、社团活动、党团活动、体育赛事、文化活动、文艺活动或其它活动。预览信息以学校实际返回记录为准。

**审批生命周期**

1. 查询结果中可操作的 `ref` 绑定 `exec.agent` 或面板专用对象，缓存 30 分钟，上限 5000。重登、尝试写入、卸载均会使相关引用失效。
2. `Board.prepare` 校验来源、操作和字段。教务读取已选课并检查冲突。预约助手先以未附加 `--yes` 的预演模式核对，手动网页操作只说明后续步骤。
3. 工具在 Host 内创建有效期 120 秒的一次性计划，调用 `ctx.approval.request`。仅 `allowed-once` 放行。工具参数没有 `confirm`、`yes` 或可绕开审批的票据字段。
4. `Board.confirm` 在等待外部服务前消费票据，检查所有权、有效期、相关记录与取消信号。同一系统互斥。审批过期、拒绝、取消或重放均不执行。
5. 顺序写入。操作异常时返回 `uncertain` 和逐项 `lines`，已成功的项目不会回滚。未知结果先核对，不自动重试。具体业务权限和结果仍由学校决定。

### one_thu_campus

只读。`topic` 必填，不接受自定义命令、地址、脚本、凭据或外部写入选项。

| topic | 参数与数据来源 |
| --- | --- |
| `agenda` | 选填 `date`、布尔值 `rain`、`oj`。读取七天的 `info.schedule`、`cal.agenda` 和当前学期待交作业 |
| `courses` | `learn.courses`，返回 `courseId` |
| `homework`、`notices`、`files` | 要求 `courseId`，分别读取 `learn.homework`、`learn.notifications`、`learn.files` |
| `rain`、`oj` | `yuketang.homework` 或 `exthw.snapshot`，OJ 过滤为已知在线评测来源 |
| `card` | `card.info`。`threshold` 为 0 至 99999 元，默认 20，低于阈值返回 `low=true` |
| `electricity`、`network` | `dorm.eleRemainder` 及 `network.balance` |
| `news` | `info.news`，可传 `page` |
| `buildings` | `info.classroomList`，返回 `building` 和 `week` |
| `classrooms` | `info.classroomState`，传 `building`、`week`，选填 `weekday` 1 至 7、`period` 1 至 6。仅显示状态 5 |

```json
{"topic":"agenda","date":"2026-12-15","rain":true,"oj":false}
```

`entries` 中提供类别、标题、时间和详情，`notes` 提示部分失败、来源时间和缺失信息。对话最多显示 60 条。个人日程备注、校园卡号、原始 HTML、下载凭证、CLI 原始错误均不作为结果透传。CLI 路径和身份管理见[登录说明](GUIDE.md)。

## 面板路由

精确路由 `POST /api/plugins/one-thu/request` 由 `ctx.connection.fetch.register` 注册，走 DSH 所有者鉴权。请求头 `Content-Type: application/json` 和 `x-one-thu: panel`。请求文本长度须小于 32768 个 JavaScript 字符单位。返回 `Cache-Control: no-store`，业务参数错误返回 HTTP 400 及 `{"error":"…"}`。

| method | params | 正常返回 |
| --- | --- | --- |
| `query` | 与 `one_thu_search` 一致 | 不做对话截断的列表或课表 |
| `campus` | 与 `one_thu_campus` 一致 | 完整 `entries` 和 `notes` |
| `preview` | 与 `one_thu_action` 一致 | `preview`、`lines`、`ticket` |
| `discard` | 仅 `ticket` | 空对象 |
| `confirm` | 仅 `ticket` | `message`、`lines`、`completed`，异常可含 `uncertain` |

面板确认依赖可信所有者界面，Host 用票据固定预览内容。对话工具无法接收面板票据。自定义请求头不构成身份验证，不要向其他人开放带所有者权限的宿主，也不要安装不可信的同源插件。

## 数据边界

- 浏览器只在独立同源连接页注入选课数据层。登录页不注入，连接页只放行两条教务业务路径，POST 需匹配学期和当前操作。清单默认不放行候补。
- 场馆参数被映射为固定子进程的参数向量，禁止 shell 拼接。只读取允许的字段。Windows DPAPI 登录数据由原助手管理。
- OneTHU 只通过外部 CLI 的固定只读操作读取。CLI 没有参与选课、预约或取消。打包白名单排除 `.local`、`references`、测试目录与用户数据。
