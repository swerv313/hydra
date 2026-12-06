// CI-only changes to the disposable checkout. Never run on a working release.
const fs = require("node:fs");
if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_REF !== "refs/heads/feature/itch-butler-connection") {
  throw new Error("Test packaging is restricted to the experimental CI branch");
}
function replace(path, original, replacement) {
  const source = fs.readFileSync(path, "utf8");
  if (!source.includes(original)) throw new Error("Expected configuration missing: " + path);
  fs.writeFileSync(path, source.replace(original, replacement));
}
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.name = "hydra-butler-test";
pkg.productName = "Hydra Butler Test";
pkg.version = "4.4.2-test." + process.env.GITHUB_RUN_NUMBER;
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
replace("electron-builder.yml", "appId: com.swerv313.hydracustom", "appId: com.swerv313.hydrabutlertest");
replace("electron-builder.yml", "productName: Hydra Custom", "productName: Hydra Butler Test");
replace("electron-builder.yml", "executableName: HydraCustom", "executableName: HydraButlerTest");
replace("src/main/index.ts", 'electronApp.setAppUserModelId("com.swerv313.hydracustom")', 'electronApp.setAppUserModelId("com.swerv313.hydrabutlertest")');
replace("src/main/constants.ts", "// Opt-in isolation for local API testing; packaged installs keep their paths.", '// Dedicated data folder for the disposable test package.\nif (app.isPackaged) {\n  const testPath = path.join(app.getPath("appData"), "Hydra Butler Test");\n  fs.mkdirSync(testPath, { recursive: true });\n  app.setPath("userData", testPath);\n}\n\n// Opt-in isolation for local API testing; packaged installs keep their paths.');

 // Explicit, independent update feed. Never use the stable /latest/download URL.
replace("electron-builder.yml", "url: https://github.com/swerv313/hydra/releases/latest/download", "url: https://github.com/swerv313/hydra/releases/download/butler-test-channel\\n  channel: test".replace("\\n", "\n"));
replace("src/main/index.ts", 'url: "https://github.com/swerv313/hydra/releases/latest/download",', 'url: "https://github.com/swerv313/hydra/releases/download/butler-test-channel",\n  channel: "test",');
replace("src/main/index.ts", "autoUpdater.logger = logger;", "autoUpdater.channel = \"test\";\nautoUpdater.allowPrerelease = true;\nautoUpdater.allowDowngrade = false;\nautoUpdater.logger = logger;");
