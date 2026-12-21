import esbuild from "esbuild";

const production = process.argv.includes("production");

const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  outfile: "main.js",
  bundle: true,
  format: "cjs",
  platform: "browser", // Fails the build if a Node built-in is imported by accident.
  target: "es2022",
  external: ["obsidian"],
  charset: "utf8",
  legalComments: "inline",
  // Left readable on purpose. Obsidian's policies do not allow obfuscated code.
  minify: false,
  sourcemap: production ? false : "inline",
  treeShaking: true,
  logLevel: "info",
});

if (production) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
