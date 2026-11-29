# Third-party dependencies

The MIT license in this repository applies to the author's code. Dependencies are referenced through package.json and the lockfile; their sources, licenses and notices are not replaced by this repository's MIT license. No DSH runtime or SDK implementation is vendored here.

| Dependency | License |
|---|---|
| @a2ui/agent, @a2ui/markdown-it, @a2ui/react, @a2ui/web_core | Apache-2.0 |
| markdown-it, zod | MIT |
| React, React DOM, esbuild and the Node/React type packages | MIT |
| TypeScript | Apache-2.0 |

See each installed package's LICENSE/NOTICE and transitive dependency metadata when redistributing dependencies or a bundle. The client imports React externally from DSH. The host imports A2UI and Zod as normal external packages; their code is not copied into this source repository. DeepSeek Harness is a separate MIT-licensed prerequisite: https://github.com/deepseek-ai/deepseek-harness . No affiliation or endorsement is implied.
