// Bundles the Claude Code MCP server (plugin/src/server.ts) and CLI (cli.ts) into the deterministic files the plugin
// ships: plugin/dist/{server,cli,askpass-helper}.mjs. ssh-remote-core (and ssh2 with it) is bundled in from node_modules.
// Run via `npm run build`; `outdir` lets the test rebuild into a temp dir.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const BUNDLES = ["server", "cli"];
/** Files copied next to the bundles: the askpass helper OpenSSH runs (resolved relative to the bundle by ssh-remote-core's ssh/openssh). */
export const ASSETS = ["askpass-helper.mjs"];

/**
 * esbuild names each bundled file by its path from here: a comment above it and, for CommonJS, the key of its wrapper. Where
 * ssh-remote-core and ssh2 sit differs between a `file:` link (`../ssh-remote-core/...`) and an installed copy
 * (`node_modules/ssh-remote-core/...`), so those paths are rewritten to the same text and the bundle is the same either way.
 */
export function normalizePaths(text) {
  return text
    .replace(/^(\/\/ |  ")(?:\.\.\/ssh-remote-core\/|node_modules\/ssh-remote-core\/)/gm, "$1ssh-remote-core/")
    .replace(/^(\/\/ |  ")ssh-remote-core\/node_modules\//gm, "$1node_modules/");
}

/** server.ts reads only the version from package.json: bundle just that, so the bundle does not change with the dependency specifiers. */
const packageVersionOnly = {
  name: "package-version-only",
  setup(b) {
    b.onLoad({ filter: /package\.json$/ }, (args) => {
      if (args.path !== join(root, "package.json")) return undefined;
      return { contents: JSON.stringify({ version: JSON.parse(readFileSync(args.path, "utf8")).version }), loader: "json" };
    });
  },
};

export async function buildPlugin(outdir = join(root, "plugin", "dist")) {
  const result = await build({
    entryPoints: Object.fromEntries(BUNDLES.map((name) => [name, join(root, "plugin", "src", `${name}.ts`)])),
    outdir,
    outExtension: { ".js": ".mjs" },
    write: false,
    plugins: [packageVersionOnly],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    sourcemap: false,
    minify: false,
    legalComments: "none",
    logLevel: "warning",
    // ssh2 loads its native accelerators in try/catch and falls back to JS, so they stay unresolved.
    external: ["cpu-features", "*.node"],
    // ssh2 and its dependencies are CommonJS: give the ESM bundle `require`, `__filename` and `__dirname`.
    banner: {
      js: [
        'import { createRequire as __createRequire } from "node:module";',
        'import { fileURLToPath as __fileURLToPath } from "node:url";',
        'import { dirname as __dirname_of } from "node:path";',
        "const require = __createRequire(import.meta.url);",
        "const __filename = __fileURLToPath(import.meta.url);",
        "const __dirname = __dirname_of(__filename);",
      ].join("\n"),
    },
  });
  mkdirSync(outdir, { recursive: true });
  for (const file of result.outputFiles) writeFileSync(file.path, normalizePaths(file.text));
  const helper = createRequire(join(root, "package.json")).resolve("ssh-remote-core/ssh/askpass-helper.mjs");
  for (const asset of ASSETS) copyFileSync(helper, join(outdir, asset));
  return outdir;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildPlugin();
