// Stops a release that would ship with missing or sandbox Polar settings, or with mixed versions.
import { existsSync, readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const problems = [];

const config = /export const POLAR_CONFIG[^{]*\{([\s\S]*?)\n\};/.exec(read("src/license.ts"))?.[1] ?? "";
const value = (name) => new RegExp(`${name}:\\s*"([^"]*)"`).exec(config)?.[1] ?? "";
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

if (value("apiBase") !== "https://api.polar.sh") problems.push("POLAR_CONFIG.apiBase is not the production address.");
if (!uuid.test(value("organizationId"))) problems.push("POLAR_CONFIG.organizationId is not a UUID.");
if (!uuid.test(value("benefitId"))) problems.push("POLAR_CONFIG.benefitId is not a UUID.");
if (!/^https:\/\/\S+$/.test(value("checkoutUrl")) || value("checkoutUrl").includes("sandbox")) {
  problems.push("POLAR_CONFIG.checkoutUrl is not a production checkout link.");
}

const manifest = JSON.parse(read("manifest.json"));
if (JSON.parse(read("package.json")).version !== manifest.version) problems.push("package.json has a different version.");
if (JSON.parse(read("versions.json"))[manifest.version] !== manifest.minAppVersion) {
  problems.push("versions.json does not match manifest.json.");
}
if (!existsSync(new URL("../main.js", import.meta.url))) problems.push("main.js is missing. Run npm run build.");
else if (!read("main.js").includes(`organizationId: "${value("organizationId")}"`)) {
  problems.push("main.js is out of date. Run npm run build.");
}

if (problems.length > 0) {
  console.error(`Not ready to release:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}
console.log(`Ready to release ${manifest.version}.`);
