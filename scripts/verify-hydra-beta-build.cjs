const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = (file) => fs.readFileSync(file,"utf8");
const pkg = JSON.parse(read("package.json"));
assert.equal(process.env.GITHUB_REF,"refs/heads/release/itch-beta");
assert.equal(pkg.name,"hydra-beta");
assert.equal(pkg.productName,"Hydra Beta");
assert.equal(pkg.version,"4.4.2-beta."+process.env.GITHUB_RUN_NUMBER);
const builder=read("electron-builder.yml"), main=read("src/main/index.ts"), constants=read("src/main/constants.ts");
assert.match(builder,/^appId: com\.swerv313\.hydrabeta$/m);
assert.match(builder,/^productName: Hydra Beta$/m);
assert.match(builder,/executableName: HydraBeta/);
for(const file of [builder,main]){
  assert.ok(file.includes("https://github.com/swerv313/hydra/releases/download/itch-beta-channel"));
  assert.ok(!file.includes("releases/latest/download"));
  assert.ok(!file.includes("butler-test-channel"));
}
assert.match(builder,/channel: beta/);
assert.match(main,/autoUpdater\.channel = "beta"/);
assert.match(main,/autoUpdater\.allowDowngrade = false/);
assert.match(main,/const PROTOCOL = "hydracustombeta"/);
assert.match(main,/setAppUserModelId\("com\.swerv313\.hydrabeta"\)/);
assert.ok(constants.includes('path.join(app.getPath("appData"), "Hydra Beta")'));
assert.ok(constants.includes('app.setPath("userData", betaPath)'));
assert.ok(constants.includes('app.setPath("sessionData", betaSessions)'));
const fixture=read("src/main/services/itch-butler/update-fixture.ts");
assert.ok(fixture.includes('app.isPackaged&&process.platform==="win32"'));
assert.ok(fixture.includes('Hydra Butler Test'));
assert.ok(!/^4\.4\.2-test\.\d+$/.test(pkg.version));
console.log("Beta installer identity, data/session paths, protocol and feed isolation verified.");

const oauth=read("src/main/services/itch-butler/oauth.ts"), account=read("src/main/services/itch-butler/account.ts");
assert.ok(oauth.includes('export const REDIRECT = "hydracustombeta://itch-oauth-callback";'));
assert.ok(oauth.includes('export const CLIENT_ID = "50b30b55fddf9e967513bfcac488c686";'));
assert.ok(oauth.includes('url.protocol !== "hydracustombeta:"'));
assert.ok(account.includes('^hydracustombeta:'));
assert.ok(!account.includes('openBetaLogin'));
assert.ok(main.includes('arg.startsWith(PROTOCOL + "://")'));
console.log("Dedicated beta OAuth application and callback verified.");
