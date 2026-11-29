import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const entry = path.join(root, "src", "client", "index.tsx");
const outfile = path.join(root, "client.js");

const result = await build({
  entryPoints: [entry],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "browser",
  target: "es2022",
  jsx: "transform",
  minify: false,
  sourcemap: false,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  external: ["react", "react-dom", "react-dom/client"],
  logLevel: "info",
});

const bundled = result.outputFiles[0].text;
// A2UI's basic catalog registers globally-named custom elements. Two copies
// (an old revision left behind by HMR, or another A2UI host) otherwise throw a
// tag collision, and reusing another copy's elements leaves an empty surface.
// Namespace every A2UI tag/class/variable in this build so this bundle always
// owns a fresh registry entry.
const a2uiNamespace = `vellens-a2ui-${Date.now().toString(36)}`;
const namespaced = bundled.replaceAll("a2ui-", `${a2uiNamespace}-`);
const wrapper = `window.__ModuleLoader__.load({
  id: '@vellens/decision-inbox',
  factory(require) {
    const module = { exports: {} };
    const exports = module.exports;
    (function (module, exports, require) {
${namespaced}
    })(module, exports, require);
    return module.exports.createClient(require);
  },
});
`;

await writeFile(outfile, wrapper, "utf8");
const size = (await readFile(outfile)).byteLength;
console.log(`wrote ${path.relative(root, outfile)} (${size} bytes)`);
