const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const root = path.resolve(__dirname, "..");
process.chdir(root);
if (
  !fs.existsSync("node_modules/electron-vite") ||
  !fs.existsSync("hydra-native/hydra-native.node")
) {
  throw new Error(
    "Run corepack yarn install --frozen-lockfile first. See docs/butler-development.md."
  );
}

// Set Chromium's path before Electron starts, including on watcher restarts.
// Override any local API-testing profile inherited from .env or the shell.
const profile = path.join(
  process.platform === "win32"
    ? process.env.LOCALAPPDATA || os.homedir()
    : os.homedir(),
  "Hydra Butler Dev"
);
fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
process.env.MAIN_VITE_USER_DATA_PATH = profile;
console.log("Butler development profile:", profile);
process.env.ELECTRON_CLI_ARGS = JSON.stringify([
  "--butler-dev",
  `--user-data-dir=${profile}`,
]);

// Keep the previous entry and chunks available if another save starts a
// rebuild while Electron is restarting. Release builds still clean output.
import("electron-vite")
  .then(({ createServer }) =>
    createServer(
      { build: { watch: { buildDelay: 200 }, emptyOutDir: false } },
      {}
    )
  )
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
