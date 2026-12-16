// Copies the built plugin into a vault: node scripts/install.mjs <vault folder>
// (or set OBSIDIAN_VAULT). Run `npm run build` first.
import { copyFileSync, existsSync, mkdirSync } from "fs";
import { join, resolve } from "path";

const vault = process.argv[2] ?? process.env.OBSIDIAN_VAULT;
if (!vault) {
  console.error("Usage: npm run install-plugin -- <vault folder>   (or set OBSIDIAN_VAULT)");
  process.exit(1);
}
if (!existsSync(join(vault, ".obsidian"))) {
  console.error(`${resolve(vault)} has no .obsidian folder: is it a vault?`);
  process.exit(1);
}
if (!existsSync("main.js")) {
  console.error("main.js is missing: run npm run build first");
  process.exit(1);
}

const target = join(vault, ".obsidian", "plugins", "obsidian-artifacts");
mkdirSync(target, { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) copyFileSync(file, join(target, file));
console.log(`Installed into ${resolve(target)}. Reload Obsidian, then enable Artifacts under Community plugins.`);
