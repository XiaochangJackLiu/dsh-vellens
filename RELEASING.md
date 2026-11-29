# 发版约定

适用范围：本仓库的 `@vellens/decision-inbox` 插件。版本以根目录 `package.json` 的 `version` 为准；它与 DSH host 的版本独立。

## 节奏与版本

- 按用户可见、可验收的里程碑发版：把相关的小功能合成一版，不逐提交发版，也不强制定期发布。显著影响正确性、数据保护或主要流程的修复，在定向复验完成后尽快发 patch。
- 采用 SemVer，tag 为 `v<package.json version>`，例如 `v0.1.0`。构建输入、文档和该 tag 的源码共同组成版本；运行时 module identity 保持 `@vellens/decision-inbox`，不能为发版随意改名。
- **1.0 前**：patch 只含兼容修复；minor 可增加能力，必要时也可包含明确声明的破坏性变化，必须写兼容窗口、受影响接口/存储和迁移或恢复办法。未经验证的数据迁移不能作为普通升级隐式执行。已有用户需要采取行动时，在 Release 开头说明。
- 可独立安装、通过约定验收且已知限制明确的版本可进入普通 Release。实验设计、兼容性待确认或需要先行反馈时用 `v0.2.0-rc.1` 一类 prerelease，GitHub 同时标为 prerelease；不得将失败/未执行的关口写成通过。插件是否 prerelease 取决于插件成熟度，而非 DSH host 名称是否带 `rc`。
- `0.1.0` 是已完成限定验证的首个普通 Release：适用范围是 Windows + DSH **0.2.2-rc.5 Web**，不表示 1.0 API 稳定性或其他平台保证。之后只有验证过的新兼容组合才能加入支持声明。

## 发布前

1. 明确一页范围与验收。Codex 负责独立代码/真实 UX 复核，实施方提供不可变 SHA、自测和兼容信息。真实 UI 验证必须留实际截图；合成夹具、真实 host 与真实用户 profile 的证据分开标记。用户选择、投递和执行结果也分别验证，不能互相代替。
2. 检查远端默认分支、tags 和 Releases。统一 `package.json` 版本；保持依赖固定和 lockfile 一致，版本变更本身不得顺带更新依赖。编写用户可读 Release notes：变化/修复、安装入口、完整 SHA、已验证兼容性、已知限制、破坏性变更及升级/恢复说明。**GitHub Releases 是对外 changelog**，不再维护重复的逐次状态表。
3. 在独立干净检出中使用 `.nvmrc` 和 `packageManager` 指定版本，按 README 从源码安装依赖、构建并运行 `pnpm test`、`pnpm run typecheck`、`pnpm run verify:a2ui`。发布验证可禁用依赖 lifecycle scripts；应记录实际命令及结果。不能用共享 node_modules 链接冒充干净安装。
4. 通过正常 bundle/profile 机制，在隔离、可丢弃的 DSH Web profile 进行实际入口 smoke：打开原生 Inbox、切换两个合成会话、核对列表与计数、显式关联只读详情、自己的证据及 Back 上下文。核对 host 实际 served bundle；测试后关闭自己的进程。不替换现用 profile，不调用模型或真实决策；如本版要声明模型交付或其他平台支持，须另有相应证据。
5. 按最小文件白名单审查源码、依赖授权、文件名和内容。禁止私有历史/链接、真实会话或卡片、凭据、个人路径、缓存、未经复核的截图和生成数据进入公开提交。暂存最终快照后运行 `pnpm run check:privacy`（完整 index），另跑 `git diff --cached --check` 并检查真实 commit 的 author、committer、message/trailers。仅使用已核验的公开 noreply 身份。hook 是补充，不能代替人工审查或扫描旧历史。

本版基线与覆盖边界见 [verification.md](docs/verification.md)。发布只改文档/元数据且实现、依赖和构建产物未变时，可明确复用该实现的独立 UI 证据，但仍须核对准确提交与产物映射，不伪称本轮重测。

## Tag 与 GitHub Release

1. 将已通过检查的最小改动提交、推送至本仓库 `main`，读回远端完整 SHA。准备 Release notes，确认没有同名版本冲突。
2. 若 tag 不存在，创建 **annotated tag** 指向该精确提交并只推送这个 tag。若同名 tag 已存在，核验其 peeled target、版本和内容；正确则复用，不正确则停止解释冲突。已公开 tag/Release 不移动、不覆盖；修复向前发新版本。
3. 使用该现有 tag 创建 GitHub Release（CLI 可用 `--verify-tag` 防止隐式造 tag），按上述成熟度选择普通/prerelease，避免重复创建。修改已发布说明只纠正文字事实，不用来替换代码或隐瞒失败。
4. 默认交付 GitHub 自动生成的该 tag 源码 ZIP/TAR 与 README 的构建安装步骤。**源码归档不是预构建可直接安装包**：先装依赖、生成 `client.js`，再通过 DSH 正常 `plugin_manager install_bundle` 安装构建目录。仅当独立 clean consumer 安装通过、依赖授权/完整性和全量隐私审查均完成时，才附加二进制或插件资产；不为有附件而附未经验证的压缩包。
5. 匿名读回公开 Release 页面、tag 对象/peeled SHA、版本与文档链接、源码归档入口；确认 `draft=false`、prerelease 状态正确。报告已发布内容与未验证部分，保留本地不可变验证记录。无 npm、Marketplace、自动盲发或其他仓库改动。

## 升级与恢复

先记录当前 tag 和 DSH profile，保留原构建目录。新版本先用隔离 profile 验证；正常升级时在目标 profile 安装新构建目录并刷新。恢复时使用先前 tag 重建，按 DSH 正常插件管理流程切回；不能假定旧代码能读取新存储格式。涉及存储不兼容时必须先有独立备份/迁移说明，不能靠回滚 tag 承诺恢复数据。
