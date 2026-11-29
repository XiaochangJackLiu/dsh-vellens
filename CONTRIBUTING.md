# 开发与协作规范

本文件是本仓库的开发规范入口；发版只引用 [RELEASING.md](RELEASING.md)，不在这里重复维护版本/发布状态。`package.json`、现有功能规格与实际验证分别说明接口、行为和证据，计划不能写成交付。

## 默认单位：一个 feature，一条实施线

每个 feature 默认固定：

- 一个短期分支，如 `feat/agent-decision-trace`；一个独立、可写的实施 **Git worktree**，其中同时只有一个实施者。
- 一份稳定路径的 `docs/features/<feature>/spec.md`，写目标、范围/非目标、Owner、接口/依赖与可验收条件。设计和 QA 证据可放在同一 feature 目录，按需补充，不再复制出另一套规格。重要决定才写 ADR；正文不堆实施经过的注释，保留必要指令与非显然约束。
- 两条互相独立、专属而可复用的 session：**Codex 设计/评审 session** 与 **DSH 实施 session**。返工回原 session，保留任务 ID、准确 revision 与交接；不为每次补丁重开会话，也不把另一 feature 的上下文混入。

在规格和有边界的任务确认后再启动实施。创建 branch/worktree 只是准备，不表示已经派发、开始或完成；本规范不自动创建 session、启动 Agent 或授予批准/合并/发布权限。例外需由项目负责人说明写入边界和原因。

## 角色与写入边界

| 角色 | 负责 | 工作位置 |
|---|---|---|
| Codex | 架构、数据契约、UX/视觉参考、任务边界；独立检查具体候选提交并实际使用界面验收 | 自己的设计/文档分支；评审时用临时干净检出或独立 QA worktree，不向 DSH 实施树写文件 |
| DSH | 按确认规格实现、自测，冻结候选并回报 | 该 feature 的专属实施 branch/worktree；同一时刻唯一写者 |
| 项目负责人/派发者 | 协调依赖、版本与实施顺序；将有实质影响的阻塞/所需决定交回 Owner | 维护明确的任务与验收交接，不靠多会话同时写同一路径协调 |

Codex 不在评审时顺手修改实施者的工作树；发现问题带证据返工，DSH 在原会话和原分支修正后提交新的不可变 SHA。共享接口有一个明确负责者；另一个 feature 通过版本化契约依赖它，不各自改一份。

工作树之间不共享可写源码、`node_modules`、生成产物目录或 profile；构建、安装与测试不能改变另一实施树的依赖元数据。Git 自身共享对象库/refs 是 worktree 的正常机制，不是共享编辑目录。

## Git worktree 与 DSH workspace

**Git worktree** 是某个 branch 的文件检出，具有独立工作目录和 index，共享同一 Git 仓库对象/refs；它不创建 DSH 会话或数据权限。

**DSH workspace** 是 Harness 的项目路径、会话与运行上下文分组；它不自动创建 Git branch/worktree，也不能替代文件写入隔离。启动实施时，明确检查 DSH workspace 的路径确实指向该 feature 的实施 worktree，不是主目录或另一 feature。创建/绑定必须是经授权的正常操作。

同一 DSH workspace 中两条 session 可能仍操作同一套文件，不能因此同时写入。**同 workspace 不等于同 Inbox**：现有会话 Inbox 仍只展示当前来源 session 的记录；现有 Agent 工作区级读取工具也不能被误当作当前会话列表。工作区历史/关系视图是独立 feature，不因本规范出现而成为已实现功能。

## 两项相依 feature 的并行例子

以下是分工与依赖示例，不是实现状态表或开工指令。两条分支先从**同一已核验的 main 完整 SHA**建立，交接中记录该基线。

| Feature | 实施分支 | canonical spec | 可先做的工作 |
|---|---|---|---|
| Agent 决策留痕（Trace） | `feat/agent-decision-trace` | `docs/features/agent-decision-trace/spec.md` | 冻结最小记录/状态与恢复契约，准备自己的实现与契约测试 |
| Workspace 决策时间线（History） | `feat/workspace-decision-history` | `docs/features/workspace-decision-history/spec.md` | 按确认的设计做 UI、合成 fixture 与测试设计；不自创真实接口或把模拟结果称为集成通过 |

Trace 是共享数据契约的写入负责方。History 的 spec 只引用 Trace 的 canonical 契约路径、版本与准确提交，不复制一份可独立漂移的接口。契约未冻结时，只能推进不依赖真实接口的部分；变更需先由 Codex 协调。

**真实集成等待 Trace 契约冻结且所需实现合入 main**。随后由负责人确认新的 main SHA，在没有活跃执行/未完成写入时，协调 History 在自己的分支同步该依赖，重新核对 fixture 与真实读回，并执行定向回归。不得重置、强推或改写另一个会话正在使用的树；也不能把两个 worktree 的未提交目录互相链接来“集成”。接口不满足时回报具体缺口，不自行扩大权限或功能范围。

两项可并行做不依赖接口的工作；并行不等于绕过依赖门、共享可写目录或同时更改 schema/routes。两个 feature 各自一份任务、一条候选验收线，所需权限与会话 Inbox 范围保持清楚。

## 实施、验收与交接

1. **派发**：给任务 ID、canonical spec revision、文件边界、固定 base、视觉参考/交互状态（有 UI 时）、非目标及可执行验收。执行方回复匹配 ID、工作树/branch 和下一个可验收节点的大致 ETA；派发者在该节点做一次核对，避免频繁催促或重复派发。
2. **自测与冻结**：使用 `.nvmrc` / `packageManager` 的已确认版本，运行受影响检查。交回完整 candidate SHA、相对 base 的 diff、测试结果、剩余 dirty 文件及其是否影响候选；代码 SHA 不等于已安装插件。没有实际提交的成果明确标为未冻结。
3. **独立 QA**：Codex 从该 SHA 作干净检出，检查规格与实际 diff，并区分“DSH 报告的自测”“Codex 本轮重跑”“真实 DSH 集成”“原型/fixture 验证”。核对应用版本、实际安装/served bundle、入口、profile 边界和验收范围；不能由单测通过推导体验已交付。
4. **实际 UX**：从用户使用的正常入口验证层级、取舍、动作与反馈。每次真实界面验收保留实际截图，标记 feature/revision 和状态；优先保留授权的会话与相关卡片上下文，排除其他会话、凭据和秘密。无法留可交付截图时明确报“截图证据缺失”，不把该 UI 门写成完全通过。原型截图不冒充真实 host。
5. **返工/结论**：回执与 PASS/conditional/FAIL/BLOCKED 分开，匹配任务/请求 ID 与准确候选。缺陷给出复现、范围、期望与证据；修正复用原 sessions，新的 SHA 才进入复验。真正需要人判断的卡片须针对性授权，浏览/测试不是代人批准。接单、批准、已应用、核验和已发布不能互相替代。
6. **回填唯一事实源**：确认的当前行为更新该 feature spec；QA 证据与代码/安装版本绑定，重要决定引用 ADR；PR/Release 记录差异及实际验证。失效的计划/状态修正或标历史，不另建重复规格。按既有授权渠道传递任务，文本留言本身不扩大执行权。

没有真实 UI、host 或特定平台证据时，把未验证项和最小下一步写清楚。合成 fixture 保持可识别，不写真实会话、密钥、原始私有材料或伪造 Owner 选择。

## PR 与公开检查

普通改动先在自己的 branch 提交并开有边界的 PR，未完成可用 draft；不直接推 main、不自行合并或替别人的候选提交。文档准备与空 feature 分支不算实现进展，也不为此推送空功能分支。

提交前暂存精确白名单，运行 `node features/public-commit-gate/check.mjs --indexed` 和 `git diff --cached --check`；让现有 pre-commit hook 检查暂存内容。人工复核文件名、内容、生成/二进制数据与授权，检查**实际 commit** 的 author/committer/trailers 使用已核验的公开 noreply 身份。启用方法与扫描限制见 [public commit gate](features/public-commit-gate/README.md)；本机状态、会话/卡片 ID、私有路径、凭据及未获准公开的设计原件不进入公开 PR。

PR 给出问题/最终行为、范围和真实验证/遗漏。修改文档只跑相应链接、内容与隐私检查；有执行代码变更才重跑必要工程验证，不用无关全套测试制造“已验收”表象。发版、tag、兼容声明与修复向前的规则统一见 [RELEASING.md](RELEASING.md)。
