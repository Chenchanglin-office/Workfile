# Weather Chat

一个用中文自然语言查天气的网页端对话应用。直接问“南京市现在多少度？”“明天上海会下雨吗？”“未来一周北京天气怎么样？”，页面会给出对话式回答和结构化天气卡片。

数据来自 [Open-Meteo](https://open-meteo.com/)，无需 API Key。服务端代理上游请求，浏览器不直接访问第三方接口。

## 快速开始

要求 Node.js 20 或更高版本，无第三方依赖，不需要 `npm install`。

```bash
node server.js
```

然后打开 <http://127.0.0.1:3000>。也可以使用：

```bash
npm start
```

开发时可用 `npm run dev`（Node `--watch` 自动重启）。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 端口 |
| `HOST` | `127.0.0.1` | 监听地址；默认只允许本机访问 |
| `LOG_DIR` | `./logs` | JSONL 日志目录 |

> 默认绑定 `127.0.0.1`。改成 `0.0.0.0` 会暴露服务，但开发者日志接口仍只接受 loopback 请求，应用本身也没有用户认证，公网部署前请自行加反向代理和访问控制。

## 支持的问法

- 实况：`南京市现在多少度？`、`上海现在体感多少？`
- 逐小时/时段：`南京今天下午会下雨吗？`、`北京明晚天气`
- 未来预报：`南京明天天气`、`杭州后天紫外线强吗？`
- 一周：`南京未来一周天气`、`这周天气`
- 空气质量：`南京空气质量怎么样？`、`PM2.5 多少？`
- 生活建议：`明天适合跑步吗？`、`要带伞吗？`
- 上下文追问：查过南京后直接问 `明天呢`、`空气质量呢`
- 帮助：`你能做什么？`

支持的城市名包括常见中文地名。带“市/省/区/县”后缀时，服务端会自动尝试去掉后缀再查一次。

## 功能

- 对话式界面，支持快捷问题、多轮城市上下文和输入法回车处理。
- 实况卡：温度、体感、湿度、风、能见度、气压、空气质量、未来 12 小时。
- 单日卡：最高/最低温、降水、UV、日出日落、白天时长、逐小时。
- 一周卡：7 天天气、温度区间、降雨概率。
- 上游失败时记录告警；空气质量失败不会阻断主预报。
- 页面内“开发者日志”面板：JSONL 路径、运行时长、最近告警/错误、requestId，可复制诊断信息。
- 前端未捕获异常会通过本机接口上报，便于开发人员定位。
- 严格 CSP，无内联脚本/样式；不引入前端框架和第三方运行时。

## 目录结构

```text
Weather Chat/
├── server.js                 # 进程入口、端口、优雅退出
├── src/
│   ├── app.js                # HTTP 路由、静态文件、API、日志端点
│   ├── reply.js              # 意图 + 天气数据 -> 中文回复/卡片
│   ├── intent.js             # 中文意图、城市、日期解析
│   ├── weather-service.js    # Open-Meteo 请求、归一化、缓存
│   ├── weather-codes.js      # WMO 天气码、AQI、格式化
│   ├── logger.js             # JSONL 日志 + 内存告警
│   └── errors.js             # 统一错误类型
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── favicon.svg
├── test/                     # node:test 测试
├── test-support/             # 测试夹具，不会被测试运行器当作测试文件
├── README.md
└── NOTICE
```

## 数据来源与许可

- 天气、预报、空气质量数据：[Open-Meteo](https://open-meteo.com/)
- 数据许可：[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- 页面卡片和页脚均展示来源与许可链接；完整归属说明见 [NOTICE](NOTICE)。

Open-Meteo 的免费 API 主要面向非商业用途；商业用途请遵守其条款并购买相应服务或自建。本项目不隶属于 Open-Meteo，也不对其数据准确性作担保。天气数据不适合作为灾害预警、航空、医疗等安全关键决策的唯一依据。

## 错误日志

- 服务端日志写入 `logs/app-YYYY-MM-DD.log`，每行一个 JSON 对象，包含时间、级别、事件、requestId、错误码和堆栈。
- 最近的 200 条 `warn`/`error` 同时保存在内存中，供页面“开发者日志”面板读取。
- 每个失败请求都返回 `requestId`；用户可复制该编号反馈给开发人员，再按编号检索日志。
- 完整的用户消息不会写入日志，只记录长度、城市、意图等必要字段。
- 开发者日志接口只允许 `127.0.0.1`/`::1` 访问。
- 日志目录已被 `.gitignore` 忽略。

## API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/health` | 健康检查 |
| `POST` | `/api/chat` | `{ "message": "...", "city": "南京" }`，`city` 可选 |
| `GET` | `/api/developer/logs?limit=50` | 本机开发者日志 |
| `POST` | `/api/developer/client-error` | 本机前端错误上报，返回 202 |

成功对话响应包含 `ok: true`、`reply`、`card`、`suggestions`、`city`、`meta`、`requestId`。失败响应：

```json
{
  "ok": false,
  "error": {
    "code": "LOCATION_NOT_FOUND",
    "message": "没有找到「...」这个地点。",
    "requestId": "…",
    "retryable": false
  }
}
```

## 测试与检查

```bash
npm test
npm run check
```

`test/` 下覆盖意图/城市/日期解析、回复组合、天气服务降级与缓存、HTTP 路由和静态资源。测试不访问真实网络，使用固定夹具。若当前环境不允许 Node 测试运行器创建子进程，可逐个直接运行：

```bash
node test/intent.test.js
node test/reply.test.js
node test/weather-service.test.js
node test/weather-codes.test.js
node test/app.test.js
```

## 已知限制

- 免费预报接口提供当前实况和未来 7 天，不能查询历史天气。
- 天气码、气温等来自数值预报/再分析产品，和地面观测站可能存在差异。
- 城市消歧按地名匹配、行政级别和人口综合排序；同名小地点可能被主城区覆盖。
- 未接入官方灾害预警。雷暴、暴雨等极端天气请以当地气象部门发布为准。
