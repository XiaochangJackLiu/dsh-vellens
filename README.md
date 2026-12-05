# DSH Vellens: Decision Inbox

[简体中文](https://github.com/XiaochangJackLiu/dsh-vellens/blob/v0.1.0/README.md) · [v0.1.0 release](https://github.com/XiaochangJackLiu/dsh-vellens/releases/tag/v0.1.0) · [MIT License](LICENSE)

A session-scoped decision inbox for DeepSeek Harness (DSH) Web. Agents turn questions that need human judgment into cards. Review the options and evidence, then respond from the sidebar next to the conversation. The agent can read your decision and record what it actually did afterward.

**A decision is not an execution result.** The Inbox shows your response, its delivery status, the execution outcome, and recorded repository changes separately. A change recorded on a card does not describe the repository's current state or grant permission to push, merge, or publish.

## What you can do

- Review choice, confirmation, parameter, and review cards, with priorities, evidence, assumptions, open questions, and revision history.
- See cards from the current session in the native right sidebar. Older cards with no recorded source session are hidden by default, not deleted.
- Open an explicitly linked card in the same workspace as a read-only view. Going back restores your reading position, expanded sections, and focus. The Inbox does not infer causality or show a free-form graph.

The session filter applies to the UI only. Agent list and get tools remain workspace-scoped, and existing owner permissions are unchanged. See the [session inbox contract](docs/features/session-inbox/spec.md).

## Compatibility

**Verified on Windows with DeepSeek Harness Web 0.2.2-rc.5.** Other DSH versions, macOS, Linux, and DSH Desktop were not verified for this release. DSH's prerelease plugin APIs may change.

You need a working DSH Web installation with plugin management, Node.js **24.18.0**, and pnpm **12.18.0**. DSH provides React. This is a local, source-only plugin. It does not provide hosting or model credentials and is not distributed through npm or a marketplace.

## Build and install

~~~sh
git clone --branch v0.1.0 --depth 1 https://github.com/XiaochangJackLiu/dsh-vellens.git
cd dsh-vellens
pnpm install --frozen-lockfile
pnpm run build:client
pnpm test
pnpm run typecheck
~~~

In the DSH Web profile where you want to use the plugin, install the built checkout through the DSH plugin manager:

~~~text
plugin_manager install_bundle target=<absolute checkout directory>
~~~

Replace the placeholder with the absolute path to the checkout you just built. Web and Desktop profiles do not automatically share installed plugins. Refresh DSH Web and select **Decision Inbox** from the global navigation to open the sidebar. Try it in a disposable profile before using it with real work.

The release source archive does not include a built `client.js`, installed dependencies, or a DSH profile. Build it before installing. Building the client does not change your DSH configuration.

## Using the Inbox from an agent session

1. Use `decision_create` to ask one specific question, with options and supporting evidence.
2. Use `decision_list` or `decision_get` to read the card's state, then `decision_pull` to retrieve the user's response.
3. Once work is complete, use `decision_record_outcome` and `decision_record_state` to record the outcome and any verified changes. Do not report a response as successful execution.

Use the schemas registered by your running DSH instance for exact tool arguments.

## Verification and releases

The [v0.1.0 verification report](docs/verification.md) describes what was tested in an isolated DSH Web profile. An empty Inbox does not generate sample cards. Older cards with missing source information cannot be claimed or migrated through the Inbox, and some legacy pending links display only a text reference. The A2UI host demo checks build compatibility; it is not the full Inbox UI.

See the [release process](RELEASING.md) and [third-party notices](THIRD-PARTY-NOTICES.md). The MIT license applies to this repository's own code; dependencies retain their own licenses.
