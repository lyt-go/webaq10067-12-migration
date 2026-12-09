# 性能剖析分析台

登记性能剖析剖面，核对操作前后的资源传输时间序列及脚本加载差异。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue   全部模块共享工作台
│   ├── src/views/ReleaseReviewView.vue  静态发行复核与发布批复
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/release/          发行上下文、图册观察器、复验清单与复核存储
│   ├── release/              构建/暂存/服务/切换 CLI（Node，零第三方依赖）
│   ├── test/                 node:test 测试（构建、服务、清单、运行时）
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理，base 相对路径）
├── .gitignore
└── docker-compose.yml
```

## 启动（开发）

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。
开发模式仍带 Vite 开发客户端；生产构建不含该客户端。

## 静态生产发行（可复现、可切换、可回滚）

### 发布

```bash
cd frontend
npm run release          # vite build + 内容寻址暂存，幂等可复现
npm run release:list     # 查看全部不可变发行与当前指针
npm run serve:release    # 零依赖静态服务器，默认 :8080
```

发布流程（`release/release-build.mjs`）：

1. `vite build`，`base: './'` 使同一份产物可发布到任意子路径；
2. 遍历 `dist` 计算每个文件 sha256，并静态识别 `import()` 动态分片（图册 profile 分片标记 `lazy`）；
3. 用规范化清单哈希得到内容寻址 `releaseId`（`rel-xxxxxxxxxxxx`），暂存到不可变目录
   `releases/<releaseId>/`，并向两个 HTML 注入 `<meta name="release-id">` 后重算清单；
4. 相同输入必然得到同一 `releaseId`，重复发布复用既有目录、不覆盖。

### 服务与地址

静态服务器（`release/release-serve.mjs`）每请求实时解析 `releases/current` 符号链接：

- 公共地址 `/`、`/desk.html`、工作台 history 深链（`/profile` 等）命中当前发行，HTML `no-cache`；
- 不可变地址 `/releases/<releaseId>/...` 命中对应不可变目录，全量 `immutable` 长缓存；
- 不存在的发行返回 404，绝不回退 current；点段穿越在 URL 解析前拦截（400）。

### 切换与回滚

```bash
npm run release:switch -- rel-xxxxxxxxxxxx
npm run release:rollback           # 沿 audit-log.jsonl 原发布记录自动找上一发行
npm run release:verify [rel-...]   # 用清单 sha256 复验目录实际字节
```

切换/回滚只原子替换符号链接、无需重启：工作台当前入口立刻指向新发行，仍打开的旧图册
（其资源走 `/releases/<旧id>/` 不可变地址）继续取旧发行内容，并发复核不串。回滚后重开旧深链，
`verify` 可沿原发布记录确认可达的是同一份生产资产；其他发行已确认的报告按各自 releaseId 独立回查。

### 图册懒加载复核

真实浏览器进入图册 `desk.html` 时，首开资源只含入口 HTML、desk 入口块与 modulepreload 垫片；
profile 散列脚本仅在点击「查看沿线剖面」后由动态 `import()` 拉取。`src/release/desk-observer.ts`
用 `performance` 资源时序记录这两类观察，按 releaseId 分键写入 localStorage（键前缀
`perf-profile-desk:release-review:`）。

### 发布批复回写性能报告

工作台「发布复验」页（`/release-review`）加载发行清单与观察，按固定 10 项复验清单自动判定
8 项（含懒加载、散列脚本、无开发客户端、清单完整性、发行隔离）并保留 2 项人工项供领用人
按所选旧发布的真实观察勾选。执行「发布批复」后，凭证回写到性能报告模块的 `复验凭证`/`状态备注`
字段与附注（含 `release=<id>`），报告保持独立可回查。

## 测试

```bash
cd frontend
npm run typecheck
npm run test:release   # node:test：构建可复现、服务隔离/回滚/穿越、清单判定
npm run test:runtime   # 经最小浏览器 shim 驱动观察器与批复回写
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 剖析剖面 | `profile` | 剖析剖面 | 剖面名称、采集时刻、页面URL |
| 资源捆包 | `bundle` | 资源捆包 | 捆包名称、文件数量、总体积 |
| 拆包分片 | `chunk` | 拆包分片 | 分片编号、所属捆包、分片尺寸 |
| 加载时序 | `waterfall` | 加载时序 | 请求编号、资源路径、耗时毫秒 |
| 脚本开销 | `scriptcost` | 脚本开销 | 脚本路径、解析耗时、执行耗时 |
| 布局偏移 | `layout` | 布局偏移 | 偏移分数、触发元素、记录时刻 |
| 绘制事件 | `paint` | 绘制事件 | 事件类型、涉及元素、发生时刻 |
| 缓存策略 | `cache` | 缓存策略 | 资源路径、缓存命中、过期策略 |
| 预加载项 | `prefetch` | 预加载项 | 目标路径、预载策略、触发时机 |
| 字体加载 | `font` | 字体加载 | 字体名称、文件格式、加载耗时 |
| 图片加载 | `image` | 图片加载 | 图片路径、原始尺寸、压缩比 |
| 三方脚本 | `thirdparty` | 三方脚本 | 脚本来源、注入方式、加载后果 |
| DOM节点 | `dom` | DOM节点 | 节点标签、子节点数、渲染时刻 |
| 懒加载项 | `lazy` | 懒加载项 | 组件路径、可见阈值、触发滚动 |
| 摇树结果 | `tree` | 摇树结果 | 入口模块、移除导出、回收体积 |
| 性能报告 | `report` | 性能报告 | 报告标题、覆盖版本、生成时刻、复验凭证 |
| 性能基线 | `baseline` | 性能基线 | 基线版本、测量指标、基线数值 |
| 对比分析 | `compare` | 对比分析 | 基准剖面、目标剖面、差异比率 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `perf-profile-desk:entries` 这一项，或调用 `resetModule(模块)`。
- 发行复核数据与业务数据分离，键前缀 `perf-profile-desk:release-review:`，按 releaseId 隔离。
