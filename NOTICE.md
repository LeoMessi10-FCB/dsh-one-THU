# 第三方代码与来源

## NextTHUxk 2.4.6

来源为用户提供的 [smartThise/NextTHUxk](https://github.com/smartThise/NextTHUxk)，上游 README 标明 MIT。本仓库 `vendor/nextthuxk` 保留 `config.js`、`gbk.js`、`data.js`、`state.js` 以及从 `render.js` 提取的课程时段常量。构建时生成 `dist/adapters/courses.js`。原项目扩展界面未装入 DSH。

MIT License

Copyright (c) NextTHUxk contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## thu-auto-reserve 1.2.0

来源为用户提供的 [OverDustD7/thu-auto-reserve](https://github.com/OverDustD7/thu-auto-reserve)。Copyright (c) 2026 OverDustD7。MIT 原文随源码保留在 `vendor/thu-auto-reserve/LICENSE`，随安装包保留在 `dist/adapters/LICENSE`。

保留四个预约助手及所需的加密、会话和时区模块。构建脚本禁用旧浏览器目录自动清理，等待管道输出完成，再结束助手进程，并关闭体育抽签报名、取消和直接提交的自动重试。普通体育预约使用交互式学校页面。

## 可选的独立 OneTHU CLI

接口参考 [OneTHU](https://github.com/smartThise/OneTHU) 的日程、校园服务与 CLI 设计。测试参考版本为 `0.11.4-fix-3`。Copyright (c) 2026 OneTHU contributors (smartThise / gjl25)。OneTHU 采用非商业许可，第三方部分另有许可，详见其 `LICENSE` 与 `LICENSES/THIRD-PARTY.md`。

OneTHU 是单独安装、本机运行的可选数据源。本插件仅执行固定的学习和生活只读查询，不使用 OneTHU 选课或提交预约。它的代码与编译产物不随本仓库的插件包分发。使用本地源码准备脚本时请遵守其许可和学校使用规范。

## 其他依赖

运行依赖 Playwright 和 Zod 由包管理器安装，React 由 DSH Web 提供。各依赖沿用自身许可。
