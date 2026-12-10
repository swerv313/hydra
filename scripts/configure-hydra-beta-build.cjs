// CI-only changes to the disposable checkout. Never run on a working release.
const fs = require("node:fs");
if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_REF !== "refs/heads/release/itch-beta") {
  throw new Error("Beta packaging is restricted to the dedicated beta CI branch");
}
function replace(path, original, replacement) {
  const source = fs.readFileSync(path, "utf8");
  if (!source.includes(original)) throw new Error("Expected configuration missing: " + path);
  fs.writeFileSync(path, source.replace(original, replacement));
}
if (!/^[1-9][0-9]*$/.test(process.env.GITHUB_RUN_NUMBER || "")) throw new Error("Invalid beta build number");
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.name = "hydra-beta";
pkg.productName = "Hydra Beta";
pkg.version = "4.4.2-beta." + process.env.GITHUB_RUN_NUMBER;
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
replace("electron-builder.yml", "appId: com.swerv313.hydracustom", "appId: com.swerv313.hydrabeta");
replace("electron-builder.yml", "productName: Hydra Custom", "productName: Hydra Beta");
replace("electron-builder.yml", "executableName: HydraCustom", "executableName: HydraBeta");
replace("src/main/index.ts", 'electronApp.setAppUserModelId("com.swerv313.hydracustom")', 'electronApp.setAppUserModelId("com.swerv313.hydrabeta")');
replace("src/main/constants.ts", "// Opt-in isolation for local API testing; packaged installs keep their paths.", '// Dedicated data folder for the beta package.\nif (app.isPackaged) {\n  const betaPath = path.join(app.getPath("appData"), "Hydra Beta");\n  fs.mkdirSync(betaPath, { recursive: true });\n  app.setPath("userData", betaPath);\n  const betaSessions = path.join(betaPath, "sessions");\n  fs.mkdirSync(betaSessions, { recursive: true });\n  app.setPath("sessionData", betaSessions);\n}\n\n// Opt-in isolation for local API testing; packaged installs keep their paths.');

 // Explicit, independent update feed. Never use the stable /latest/download URL.
replace("electron-builder.yml", "url: https://github.com/swerv313/hydra/releases/latest/download", "url: https://github.com/swerv313/hydra/releases/download/itch-beta-channel\\n  channel: beta".replace("\\n", "\n"));
replace("src/main/index.ts", 'url: "https://github.com/swerv313/hydra/releases/latest/download",', 'url: "https://github.com/swerv313/hydra/releases/download/itch-beta-channel",\n  channel: "beta",');
replace("src/main/index.ts", "autoUpdater.logger = logger;", "autoUpdater.channel = \"beta\";\nautoUpdater.allowPrerelease = true;\nautoUpdater.allowDowngrade = false;\nautoUpdater.logger = logger;");

// Separate OS protocol registration; never take over the stable/test protocol.
replace("src/main/index.ts", 'const PROTOCOL = "hydracustom";', 'const PROTOCOL = "hydracustombeta";');
const main = fs.readFileSync("src/main/index.ts", "utf8");
fs.writeFileSync("src/main/index.ts", main.replaceAll('arg.startsWith("hydracustom://")','arg.startsWith(PROTOCOL + "://")'));
