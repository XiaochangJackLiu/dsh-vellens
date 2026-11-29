# DSH Vellens — Decision Inbox

DeepSeek Harness Web 的会话决策收件箱。Agent 将需要人判断的问题整理为卡片；人在原对话旁比较选项、查看依据并响应，Agent 读取决定、回填执行结果与仓库变化登记。

这是一个独立的本地插件源码仓库，MIT 授权。没有模型账号、服务端托管或 npm/Marketplace 发布。

当前版本：[v0.1.0 Release](https://github.com/XiaochangJackLiu/dsh-vellens/releases/tag/v0.1.0)。发版按可验收的用户里程碑推进，规则见 [RELEASING.md](RELEASING.md)。

## 当前能力

- 原生右侧栏列表和详情，按当前工作区及来源会话筛选、计数和刷新；来源未知的旧卡默认不显示，不会删除。
- 选择、确认、参数和评审卡；优先级、证据、假设、开放问题以及修订历史。
- 明确区分用户选择、投递状态、执行结果和本卡自己的仓库变化登记；登记不是仓库当前状态，也不是提交权限。
- 在同一工作区内显式只读浏览关联卡并返回，保留阅读位置、展开和焦点；不提供自由图谱，不推断因果。
- Agent 可用结构化工具创建/读取/响应后拉取结果，并登记执行与实际变化。

当前会话筛选是 UI 上下文边界；原有 Agent 工作区级 list/get 契约和 owner 授权不因此改变。[行为契约](docs/features/session-inbox/spec.md)。

## 兼容性与前提

已验证目标为 Windows 上 DeepSeek Harness **0.2.2-rc.5 Web**。使用其正常 plugin bundle、右侧栏、storage domain、workspace/session 和 owner Fetch 接口。其他 DSH 版本、macOS/Linux、Desktop 不在本次独立安装验证范围。依赖的 DSH 接口仍可能随预发布版本变化。

构建使用 Node **24.18.0**、pnpm **12.18.0**；React 由 DSH host 提供。依赖固定在 lockfile 中。正常 DSH 安装和插件管理工具可用是前提；插件不提供任何模型凭据。

## 从源码构建并安装

~~~sh
git clone --branch v0.1.0 --depth 1 https://github.com/XiaochangJackLiu/dsh-vellens.git
cd dsh-vellens
pnpm install --frozen-lockfile
pnpm run build:client
pnpm test
pnpm run typecheck
~~~

在需要使用它的 DSH Web profile 中，通过正常的插件管理工具安装本地目录：

~~~text
plugin_manager install_bundle target=<absolute checkout directory>
~~~

`target` 替换为刚构建的目录。安装前确认正在使用的 profile；Web 与 Desktop profile 不会自动共享插件。安装完成后刷新 Web 页面，在原生全局导航选择“决策收件箱”，右栏中浏览当前会话卡片。先在可丢弃测试 profile 验证再用于真实任务。

仓库不提交生成的 `client.js`、node_modules 或任何 profile；必须先构建。普通构建不会修改 DSH 配置。

## Agent 使用方式

让当前会话 Agent 用 `decision_create` 提交一个有边界的问题，附问题、选项和依据；用 `decision_list` / `decision_get` 读回结构化状态，用 `decision_pull` 接收已响应的结果。实际工作完成后用 `decision_record_outcome` / `decision_record_state` 回填；只登记可证实的变化，不将用户选择当作执行成功。工具准确参数以运行时注册 schema 为准。

卡片只组织决策和反馈，不额外授予 Agent 推送、合并、发布或任何权限。公开仓库的安装示例不代表授权执行真实操作。

## 验证与限制

[本次导出验证](docs/verification.md)记录准确覆盖范围，区分独立隔离 DSH Web 与真实用户配置。界面没有卡时不会制造示例决策。历史无来源记录不会默认显示，不提供认领/迁移；部分旧 pending 关联只显示引用文字。A2UI host demo 保留为兼容构建检查，不是完整 UI。

## 开发与协作

开发规范统一见 [CONTRIBUTING.md](CONTRIBUTING.md)：每个 feature 独立 branch/worktree/spec，固定 Codex 设计与独立验收、DSH 实施会话；相依任务先明确契约，再集成。发版规则仍以 [RELEASING.md](RELEASING.md) 为准。

MIT 仅适用于本仓库作者代码。外部依赖保留自身授权，见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
