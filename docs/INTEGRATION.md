# DSH 集成与接口

[首页](../README.md) · [使用指南](GUIDE.md) · [维护手册](MAINTENANCE.md)

## 插件结构

`dsh-one-thu` 是一个同时提供 Host 和 Web 客户端的 DSH bundle。`package.json` 使用清单版本 1，`cordis.patch.yml` 插入 `one-thu`。命名清单在 `dsh-plugin.naming.json`。宿主与面板分别加载 `dist/index.js`、`dist/client.js`。

| 文件 | 职责 |
| --- | --- |
| `src/index.ts`、`src/input.ts` | 注册三个对话工具和一个精确路由，严格解析请求，对接 DSH 审批 |
| `src/portal.ts`、`src/browser-profile.ts` | 管理共享浏览器、站点白名单、同源访问、保留登录、独占使用和退出 |
| `src/ratings.ts` | 校方教评分档与社区课程评分，分别校验与缓存 |
| `src/handoff.ts` | 处理各服务的官方认证入口、本人验证提示和活动室办理指引 |
| `src/sports-page.ts` | 读取体育目录、普通时段、本人预约和抽签记录，核对场地与场次，导航至校方服务 |
| `src/board.ts`、`src/week.ts` | 管理查询目标、确认单、并发、回查与常规周冲突 |
| `src/courses.ts` | 教务学期、中文编码、表格解析、提交表单与回执校验 |
| `src/reservations.ts`、`src/venues.ts` | 场地可用区间、预约记录、参与人和申请校验 |
| `src/school.ts`、`src/campus.ts` | 学习与生活读取、日期换算、日程聚合和字段筛选 |
| `src/client.tsx`、`src/services.tsx`、`src/shared.ts`、`src/panel.css` | 侧栏和主面板、清单、核对弹窗、日程与预警 |

Host 注入 `connection`、`tools`、`approval`。客户端使用宿主的 React 兼容运行时、`slots` 与 `locale`，注册 `sidebar.panellist` 入口和 `main` 视图。Host 配置为严格对象，空对象即可启动。

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `browser` | `auto` | 可选 `chrome`、`msedge`、`chromium`。自动模式依次尝试三者，Chromium 需本机已有对应版本 |
| `queryTimeoutMs` | 90000 | 整数，5000 至 300000 毫秒。首次页面导航上限 30 秒，学习生活整次查询上限 180 秒 |

## 对话工具

返回值是文本。查询成功时返回 JSON 字符串，操作被拒绝时返回提示。工具描述中的 JSON Schema 用于 DSH 参数展示，Host 还会严格校验未知字段、日期、范围、操作与目标是否匹配。学校返回的文本仅作为数据处理。

### `one_thu_search`

必填 `area` 和 `action`。登录和状态为全局操作，约定使用 `area=course`。日期为北京时间 `YYYY-MM-DD`。

| area | action | 其他输入 |
| --- | --- | --- |
| 任一合法区域 | `login`、`status` | 打开或唤起校园窗口、检查门户。`opened` 表示存在活动浏览器，`background=true` 表示无头模式，`connected` 表示门户已验证 |
| `course` | `search`、`mine`、`timetable` | `semester` 形如 `2026-2027-1`，末位 1 秋、2 春、3 夏。搜索需要 `keyword`，可传 `by` 为 `name`、`teacher`、`code`，`page` 1–200，`available` 布尔值 |
| `course` | `ratings` | `keyword` 填完整课程名。官方教评另需 `semester`，建议同时传 `courseCode` 字符串以保留前导零。省略课号时尝试查课，要求唯一匹配。指定教学班时还需传 `section` 和课号、学期。省略学期只查询公开社区分 |
| `sport` | `catalog`、`search`、`mine`、`lotteries` | 目录不需日期。搜索需要 `date` 和 `keyword`，可传 `court` 精确匹配球台或场号、`start` 匹配开始时间、`page` 取第 1–200 页。后两项查预约和抽签记录 |
| `space` | `search`、`mine` | 搜索需要 `date`，可用 `keyword` 筛选研讨间类型 |
| `seat` | `search`、`mine` | 搜索需要今天或明天的 `date`。`library` 是字符串，35 北馆、64 西馆、89 文科、6 法律、19 美术、29 金融，默认 35 |
| `room` | `search`、`mine`、`drafts` | 搜索需要 `date`，可传 `keyword`，其余查询待审和被拒的申请或草稿 |

普通 `rows` 包含 `title`、`detail`、`info`、`actions`。只读行省略 `ref`，仅对带有 `ref` 且 `actions` 非空的行发起其列出的操作。球台和场号行的结构见下文。对话列表最多传回 25 行，`total` 表示本批查询得到的行数。常规周课表由 `schedule` 返回。已选课程和周课表可以在同一入口提供 30 分钟撞课参考。

```json
{"area":"course","action":"search","semester":"2026-2027-1","keyword":"微积分","available":true}
```

#### 评分查询

`{"area":"course","action":"ratings","keyword":"微积分A(1)","semester":"2026-2027-1"}`

课程检索和操作使用英文枚举。旧输入 `by=kcm/kch` 与 `flag=bx/xx/rx/ty` 仍会在校验时转成对应的英文值。志愿统一使用 `rank`。教务页面缺少明确类别时省略 `flag`，必须由用户选择，不能从院系、选课说明或同名班次推断。教务 HTTP 表单仍按学校要求发送原字段。社区编号在插件内部及面板使用 `communityId`，对话保留 `sqid`。

对话直接返回 `official`、`community`、`notes`、`source` 和量表 `scale`，面板结果置于 `ratings`。校方每行有 `teacher/mean/count/highPercent/counts`，依序表示教师、七分制均分、人数、6–7 分百分比、从 1 到 7 分的人数。社区逐条返回 `teacher/department/sqid/mean/count`，满分 5，保留社区编号，禁止跨教师合并。来源分别报错，空数组不代表零分，不签发操作引用。

查询具体教学班时，`courseCode` 和 `section` 分别复制查课结果中的课号、课序号字符串，前导零须原样保留。先在本对话或面板最近一页查课或已选记录中核对，30 分钟后失效。没有对应记录时按课号重新查课，无法确认任课教师则停止。教务和社区各自按完整姓名筛选，教师缺失或歧义不会借用其他条目的分数。未指定 `section` 时返回同名课程逐条记录，不能据此认定某一教学班得分。社区 `sqid` 不能当作课序号使用。

仅在评分查询时读取固定的公开 HTTPS 索引，禁止重定向，不带认证。上限 2 MiB，超时 7 秒，保留投影 15 分钟。教务教评走现有同源页面，按学期、课号、课名暂存成功结果 10 分钟，最多 40 组，登录失效清理时丢弃。

#### 体育查询

知道项目时直接 `search`，无需先查目录。只问可用时段时可传 `summaryOnly: true`，不要同时翻页。下列日期仅为示例。

```json
{"area":"sport","action":"search","keyword":"乒乓球","date":"2026-12-16","summaryOnly":true}
```

汇总不生成 `ref` 或 `rows`。按 `date`、`summary[].venue`、`mode` 和 `times[].period` 读取 `courts`。`warning` 是按常规周给出的撞课提示，`started` 仅在已开始时出现。抽签、游泳等没有具体场号的结果列在 `additional`，超过 25 项会提示缩小范围。保留 `message` 中的部分加载、网页限制和无可选提示。仅在需要浏览项目或查校方独立入口时请求目录。

```json
{"area":"sport","action":"catalog"}
```

`catalog` 数组按 `category` 分组，`venues` 为官网分馆名。将其中一个名称用作搜索关键词。独立服务在 `rows` 中返回，只提供 `guide`。

```json
{"area":"sport","action":"search","keyword":"乒乓球","date":"2026-12-15","court":"乒16","start":"19:00"}
```

具体操作时省略 `summaryOnly`，用同一日期、场馆、球台和开始时间重查。球台行返回 `title`、`court`、`start`、`end`、适用的 `mode`、`started` 及操作信息。读取顶层 `date` 和时段的 `warning`，不再依赖每行重复的 `detail`、`info` 或 `started: false`。日期需替换为实际查询日期。省略 `court` 和 `start` 查询所有匹配场次。对话的 `summary` 按场馆、模式与时间列出本次读到的可选场号，`courtCount` 是匹配的场地数，包含不可选场地。时段的 `started` 表示已开始。场地明细按每页 25 行返回，`page`、`pages` 用于翻页。用 `rows` 中对应的 `ref` 打开具体场次。面板返回完整的 `grids` 与 `rows`，分别表示矩阵坐标和可操作的记录。已结束或校方未确认可选的格子无操作引用。场地、场次内部编号只在服务端保留。

### `one_thu_action`

必填 `operation`、`items`，后者是仅含目标 `ref` 及适用选项的数组。引用必须来自本次对话当前可操作的返回行。除 `enroll` 外，每次只接受一条记录。

| operation | 条件与参数 |
| --- | --- |
| `enroll` | 最多 12 门同一学期的课。每项需要 `flag` 为 `required` 必修、`restricted` 限选、`elective` 任选或 `sports` 体育，以及 `rank` 1–3。顶层 `waitlist` 默认关闭 |
| `rank`、`drop` | 对已选课改志愿或退选。改志愿时在目标项中传新 `rank` |
| `reserve` | 顶层 `start`、`end` 格式为 `HH:mm`，必须在当前空闲区间内。研讨间可传 `members` 学号字符串数组，排除本人。活动室需 `subject`、`organizer`、`usage`、`participants`、`type`，类型枚举见 `src/shared.ts` |
| `sport`、`open` | 打开校方普通预约或座位图，后续选择、验证和付款由本人完成 |
| `guide` | 仅限当前体育目录返回的独立入口。按名称点击并校验校方页面，无自定义网址，不接受须知 |
| `lottery` | 报名已查到的体育抽签，重新核对计划和场次 |
| `cancel` | 核对并取消本人体育、研讨间或座位预约 |
| `revoke`、`remove` | 撤销待审申请并删除草稿，或仅删除指定草稿 |

以下示意中 `ref` 必须替换成搜索返回的真实引用。

```json
{"operation":"enroll","items":[{"ref":"<本对话中返回的 ref>","flag":"required","rank":1}],"waitlist":false}
```

Host 先生成预览，向 `ctx.approval.request` 传入当前 `agent`、`callId`、`signal`、`toolName` 和完整核对摘要。只有 `allowed-once` 进入确认环节。传入自称批准的字段会被拒绝。审批异常、拒绝或取消都会释放确认单。返回 `message`、`lines` 及可选 `uncertain`。不确定时必须先回查学校记录。

### `one_thu_campus`

只读。必填 `topic`。返回 `entries`、`notes` 和适用的 `balance`、`low`。对话最多返回 60 行及 `total`、截断提示。面板显示本次取得的完整结果。

| topic | 参数与说明 |
| --- | --- |
| `agenda` | `date` 为七天起始日，默认今天。`rain`、`oj` 为可选布尔值。部分来源失败写入 `notes`，未知截止时间的待交项仍保留 |
| `courses` | 当前学期网络学堂课程，每行包含 `courseId` |
| `homework`、`notices`、`files` | 用 `courseId` 查询作业、公告或课件摘要 |
| `rain`、`oj` | 按需查询作业。雨课堂上限 20 门、每门 200 条活动，OJ 上限 40 个作业。未明确标记已交的记录提示核对 |
| `card` | `threshold` 范围 0–99999，默认 20。`low` 是余额严格低于预警线的结果 |
| `electricity`、`network`、`news` | 宿舍剩余电量、校园网摘要、新闻。新闻可传 `page` 1–100 |
| `buildings`、`classrooms` | 先查楼名，再将 `building`、`week` 传给空教室查询。可筛选 `weekday` 1–7、`period` 1–6 |

## 面板通道

面板使用宿主所有者权限下的精确路由 `POST /api/plugins/one-thu/request`。请求头为 `Content-Type: application/json` 和 `x-one-thu: panel`。请求体为 `{"method":"query","params":{"area":"course","action":"status"}}` 形式，文本长度小于 32768。响应设置 `Cache-Control: no-store`，参数或业务异常返回 400 和 `error`。

| method | params | 结果 |
| --- | --- | --- |
| `query`、`campus` | 与相应查询工具一致 | 结构化查询对象 |
| `preview` | 与操作工具一致 | `ticket`、`preview`、`lines`，只进行校验与核对 |
| `confirm` | 仅 `ticket` | 消费一次确认单，回查目标，返回结果和已完成的引用 |
| `discard` | 仅 `ticket` | 丢弃当前面板的确认单 |
| `remember` | `{"confirmed":true}` | 仅面板主动勾选后调用，使用插件独立的持久浏览器资料登录 |
| `background` | `{"confirmed":true}` | 面板在门户验证、已保留登录且无其他操作或待办理标签页时切入无头浏览器 |
| `close` | `{"confirmed":true}` | 面板确认退出，关闭校园窗口、作废当前会话并清除插件保留的浏览器资料 |

## 状态与边界

### 认证与服务可用性

- `status.connected` 只反映信息门户当前页面的登录标记，公开欢迎页不算已登录。所有服务共用一个浏览器上下文，各站点仍可能单独过期。网络学堂和门户的防伪字段在原页面内用于同源请求，不传给面板和模型。
- 网络学堂、校园卡、宿舍、座位和体育场馆按需走校方入口。OJ 只接受课程平台提供的清华统一身份认证地址。需要扫码、密码或验证码时，用户在当前校园窗口操作。余额等待读取到数字后才返回，校园网仅解析账户摘要表。
- 座位余量接口明确报告登录超时、过期或失效时，每次查询最多重连一次并重读该请求。研讨间只返回可核对的房间，部分类型失败用 `message` 标明，全部失败报错。活动室查询受限时显示校方办理说明，不生成申请目标。
- 体育查询使用服务端返回的实时余量。通过接口读普通场次时，同一分馆的设备类别、楼宇和详情最多三路并发，全部结束后才继续。指定球台或开场时间时不查抽签。网页模式在 60 秒内允许从上一条完整的单馆球场结果切换到同一场馆的另一天。仅复用当前页面的导航位置，仍要读取并校验新请求。刷新同一天及确认前往预约时重新进入场馆。体育查询收到 `1130002` 时转到官网，同一体育标签页后续查询直接读取网页。关闭该标签页后重新判断。首次读取目录遇到页面切换或网络异常时，可回到官网重查一次，明确的权限失败或取消不会触发重试。网页查询每次最多核对四个匹配场馆。普通时段与按日期分组的项目分别解析。先等待日期控件可用，只接收本次页面操作开始后发出的列表请求。订单、抽签记录可能分页，读取个人中心时同时处理官网自动恢复上次所选栏目的情况。
- 网页路径的普通时段只提供 `sport` 导航，订单及抽签记录的 `actions` 为空。页面通过滚动场地列表读取后续数据，最多追加 12 批。校方报告尚有余项或加载失败时标记结果不完整。确认导航时重新核对场馆、日期、场号、时段、所提供的场地与场次编号及余量，无法核对时停止，`completed` 为空。不会选择具体场地、同意须知或提交订单。成功交给用户的标签页从查询缓存中移出，避免后续查询覆盖未完成的表单。写入失败不会转到页面重做。体育和研讨间的明确失败回执不会计为已完成。研讨间设备编号只有能无损转换时才转成整数。

### 操作隔离

- 一个插件实例管理一个用户的校园浏览器。DSH 会话按 agent 对象隔离操作引用，面板使用独立作用域。切换对话或入口需重新查询，不能把同一个 Profile 用作多用户服务。
- 查询引用使用随机 UUID，最多保留 30 分钟及 5000 条。对话只保存本页返回的可操作目标，体育汇总仍覆盖已读场次。确认单最多 50 份，最长有效 120 秒，不能超过目标剩余有效期。服务端保留具体计划和已提示的选课风险，回查出现新冲突或限制时必须重新预览。确认请求不能改变已核对的参数。
- 同一业务区互斥，学习与生活查询共用一把锁。只读的门户状态检查独立于业务锁，退出时作废尚未返回的旧状态。重要写入回查后执行，异常停单，操作开始后清除同业务区历史引用。不会自动重试未知结果。
- 校园窗口默认使用独立的临时浏览器上下文，按需打开校方服务页面。教务日历和宿舍页面有校方发布的 HTTP 地址，只应在可信校园网络使用。仅允许目标站点及其同主机 HTTPS 升级。工具不接收任意 URL 或登录凭据。
- 本机保留功能只可由面板开启。专用浏览器目录为 `$DSH_HOME/plugins-data/one-thu/web/campus-browser`，默认根目录为 `~/.dsh`。同一 DSH 数据根目录共用一个保留设置，使用时加独占锁。插件不读取日常浏览器资料，不导入、导出浏览器登录状态。浏览器自行管理站点的持久数据。前后台切换时独占同一资料目录，只在内存中接续允许服务域的非分区会话 Cookie，切换结束释放临时列表。没有额外的登录快照，页面表单、sessionStorage 和打开的标签不会转移。
- 前台、无头和临时浏览器都显式启用 Chromium 沙箱。保留登录模式从 INFO 的固定个人门户路径 `/f/info/gxfw_fg/common/index` 进入，核对站点和已认证页面标识。公共欢迎页或 HTTP 200 本身不能证明已登录。转入后台验证失败时恢复可见校园窗口。
- 门户验证失败会终止本次日程汇总。面板收到带 `loginRequired: true` 的错误时，门户恢复后只清除这类提示。某一学习平台单独缺少授权时，在 `notes` 中指明来源并保留其他成功结果。
- 下次访问校园服务时，已保留登录的用户会按需启动后台浏览器。网络学堂、雨课堂、OJ、校园网的只读查询需要验证时，独占操作可切回前台，先核对门户再打开固定服务入口。并发操作或其他服务需用户通过 `login` 切换，待验证目标只保留服务标识。体育和选座在确认后回到前台。不会自动重放写入。
- 后台查询 OJ 时先尝试已有授权。雨课堂与 OJ 的只读接口遇到 401、403、重定向、登录页面或已知认证错误码时进入验证流程。接口重定向地址不用于前台导航。雨课堂页面导航中断读取时，只允许在同一会话、同一页及同源地址内重试一次 GET。其他服务错误按失败处理，不能据此判断作业为空。
- 关闭最后一个临时标签页会释放临时浏览器上下文并作废会话内引用。新保留会话等待清理完成再启动，不继承临时资料。
- 手动关闭窗口和宿主卸载会释放浏览器并作废会话内的引用及确认单。保留模式下 `status.remembered` 为真，即使窗口关闭也可在面板确认清除。查询状态不会自动启动浏览器。保留设置不保证学校会话有效。已提交记录留在学校，DSH 历史按宿主设置管理。
