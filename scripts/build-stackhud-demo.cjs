/**
 * Build the isolated portfolio replay from the original StackHUD renderer.
 * Usage from the portfolio: node scripts/build-stackhud-demo.cjs
 * Optional: --source <canonical StackHUD folder> --out <output folder>
 * Uses already-installed StackHUD dependencies. Never modifies its source.
 */
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { createRequire } = require("node:module");

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : path.resolve(process.argv[index + 1]);
}

const portfolioRoot = path.resolve(__dirname, "..");
const sourceRoot = option("--source", path.resolve(portfolioRoot, "..", "Stack Society PokerNow Analyzer"));
const outputRoot = option("--out", path.join(portfolioRoot, "public", "demos", "stackhud"));
const fromStack = createRequire(path.join(sourceRoot, "package.json"));
const esbuild = fromStack("esbuild");
const postcss = fromStack("postcss");
const tailwind = fromStack("@tailwindcss/postcss");
const sourcePath = (relative) => path.join(sourceRoot, relative).replaceAll("\\", "/");
const componentRoot = "apps/web/src/components/";

// The actual original public fixture is imported directly, not fetched at runtime.
const entry = `
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import LandingReplayContent from ${JSON.stringify(sourcePath(componentRoot + "landing/landing-replay-content.tsx"))};

function ReplayDemo() {
  useEffect(() => {
    const root = document.getElementById("root");
    const resize = () => {
      parent.postMessage({
        type: "stackhud-demo-height",
        height: root.getBoundingClientRect().height
      }, location.origin);
    };
    const measure = (event) => {
      if (event.source !== parent || event.origin !== location.origin || event.data?.type !== "stackhud-demo-measure") return;
      resize();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    window.addEventListener("message", measure);
    resize();
    return () => { observer.disconnect(); window.removeEventListener("message", measure); };
  }, []);
  return <main id="demo" className="replay-demo">
    <LandingReplayContent />
  </main>;
}

if (parent !== window) document.documentElement.dataset.embedded = "true";
createRoot(document.getElementById("root")).render(<ReplayDemo />);
`;

const originalSourcePlugin = {
  name: "original-stackhud-source",
  setup(build) {
    build.onResolve({ filter: /^@\// }, ({ path: importPath }) => {
      const base = path.join(sourceRoot, "apps/web/src", importPath.slice(2));
      const resolved = [base, base + ".tsx", base + ".ts"].find((candidate) => fs.existsSync(candidate));
      if (!resolved) throw new Error("Cannot resolve StackHUD source: " + importPath);
      return { path: resolved };
    });

  },
};

const scannedSources = [
  componentRoot + "replayer/board-replayer.tsx",
  componentRoot + "replayer/pieces.tsx",
  componentRoot + "replayer/cards.ts",
  componentRoot + "ui/money-text.tsx",
];

// The replay module uses one animation defined in the StackHUD global stylesheet.
const globalStyles = postcss.parse(fs.readFileSync(sourcePath("apps/web/src/app/globals.css"), "utf8"));
const chipStyles = globalStyles.nodes.filter((node) =>
  node.selector === ".board-replayer-chip" ||
  (node.name === "keyframes" && node.params === "board-replayer-chip-enter")
);

const css = `
@import "${sourcePath("node_modules/tailwindcss/index.css")}" source(none);
${scannedSources.map((file) => `@source "${sourcePath(file)}";`).join("\n")}
${chipStyles.map((node) => node.toString()).join("\n")}
body { margin:0; background:#080808; color:white; font-family:Arial,Helvetica,sans-serif; overflow-x:hidden; }
#root { padding:12px; }
.replay-demo { min-width:0; max-width:1400px; margin:auto; --landing-playfield-height: clamp(225px, 58vw, 726px); }
button { -webkit-tap-highlight-color:transparent; }
/* The parent sizes embedded documents; their timeline remains independently scrollable. */
html[data-embedded], html[data-embedded] body { overflow:hidden; }
@media(prefers-reduced-motion:reduce) {
  *,*::before,*::after { scroll-behavior:auto!important; transition:none!important; animation:none!important; }
}
`;

async function main() {
  fs.mkdirSync(outputRoot, { recursive: true });
  const bundle = await esbuild.build({
    write: false,
    stdin: { contents: entry, loader: "tsx", resolveDir: sourceRoot },
    outfile: path.join(outputRoot, "demo.js"),
    bundle: true,
    minify: true,
    legalComments: "eof",
    jsx: "automatic",
    platform: "browser",
    target: ["es2020"],
    nodePaths: [path.join(sourceRoot, "node_modules")],
    plugins: [originalSourcePlugin],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const styles = await postcss([tailwind({ base: sourceRoot, optimize: true })]).process(css, {
    from: path.join(outputRoot, "input.css"), to: path.join(outputRoot, "demo.css"),
  });
  for (const output of bundle.outputFiles) {
    if (output.path.endsWith(".css")) {
      fs.writeFileSync(output.path, styles.css + "\n" + output.text);
    } else {
      fs.writeFileSync(output.path, output.contents);
    }
  }
  const revision = (file) => createHash("sha256").update(fs.readFileSync(path.join(outputRoot, file))).digest("hex").slice(0, 12);
  fs.writeFileSync(path.join(outputRoot, "replay.html"), `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>StackHUD · Real hand replay</title><link rel="stylesheet" href="./demo.css?v=${revision("demo.css")}"></head>
<body><div id="root"></div><script src="./demo.js?v=${revision("demo.js")}" defer></script></body></html>`);
  console.log("Built isolated StackHUD replay: " + outputRoot);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
