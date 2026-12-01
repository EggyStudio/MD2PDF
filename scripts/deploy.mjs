// Copies the built plugin (main.js, manifest.json, styles.css) into a vault's
// plugin folder. Target: $MD2PDF_PLUGIN_DIR, else "pluginDir" in the
// git-ignored deploy.local.json. Settings (data.json) in the target are kept.
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "fs";
import { join } from "path";

let dir = process.env.MD2PDF_PLUGIN_DIR;
if (!dir && existsSync("deploy.local.json")) {
  dir = JSON.parse(readFileSync("deploy.local.json", "utf8")).pluginDir;
}
if (!dir) {
  console.error("No target: set MD2PDF_PLUGIN_DIR or create deploy.local.json with {\"pluginDir\": \"<vault>/.obsidian/plugins/md2pdf\"}");
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
for (const f of ["main.js", "manifest.json", "styles.css"]) copyFileSync(f, join(dir, f));
console.log("Deployed to " + dir);
