import { app, dialog } from "electron";
import { spawn } from "node:child_process";
import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { basename, join } from "node:path";
import { mkdir } from "node:fs/promises";
import { authenticationAccepted, parseButlerListener } from "./protocol";

let probing = false;

/**
 * Connection diagnostic only. Launches a user-selected trusted Butler executable,
 * authenticates on loopback, and terminates it. No account or download operations.
 */
export async function checkButlerConnection(): Promise<{ ok: boolean; message: string }> {
  if (probing) return { ok: false, message: "A connection check is already running." };
  probing = true;
  try {
    const selection = await dialog.showOpenDialog({
      title: "Select the official Butler executable",
      properties: ["openFile"],
      ...(process.platform === "win32" ? { filters: [{ name: "Butler executable", extensions: ["exe"] }] } : {}),
    });
    if (selection.canceled || selection.filePaths.length !== 1) {
      return { ok: false, message: "No executable selected." };
    }
    const executable = selection.filePaths[0];
    const expected = process.platform === "win32" ? "butler.exe" : "butler";
    if (basename(executable).toLowerCase() !== expected) {
      return { ok: false, message: "Please select the official " + expected + " file." };
    }
    const directory = join(app.getPath("userData"), "itch-butler");
    await mkdir(directory, { recursive: true });
    await probe(executable, join(directory, "butler.db"));
    return { ok: true, message: "Butler connection and local authentication succeeded." };
  } catch {
    return { ok: false, message: "Could not connect to Butler. Check that the selected executable is official, current and runnable." };
  } finally {
    probing = false;
  }
}

function probe(executable: string, dbpath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [
      "daemon", "--json", "--transport", "tcp", "--keep-alive",
      "--dbpath", dbpath, "--address", "https://itch.io",
      "--user-agent", "Hydra-Custom/" + app.getVersion(),
      "--destiny-pid", String(process.pid),
    ], { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    let socket: Socket | undefined;
    let finished = false;
    let received = "";
    const timer = setTimeout(() => finish(new Error("Butler timed out")), 15000);
    function finish(error?: Error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      lines.close();
      socket?.destroy();
      if (child.exitCode === null && !child.killed) child.kill();
      if (error) reject(error);
      else resolve();
    }
    child.on("error", () => finish(new Error("Butler failed to start")));
    child.on("exit", () => finish(new Error("Butler exited")));
    lines.on("line", (line) => {
      if (finished || socket) return;
      try {
        if (line.length > 65536) throw new Error("Oversized listener message");
        const listener = parseButlerListener(line);
        if (!listener) return;
        socket = createConnection({ host: "127.0.0.1", port: listener.port });
        socket.setEncoding("utf8");
        socket.on("error", () => finish(new Error("Butler socket failed")));
        socket.on("close", () => finish(new Error("Butler socket closed")));
        socket.on("connect", () => socket?.write(JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "Meta.Authenticate",
          params: { secret: listener.secret },
        }) + "\n"));
        socket.on("data", (chunk: string) => {
          received += chunk;
          if (received.length > 65536) return finish(new Error("Oversized reply"));
          let index: number;
          while ((index = received.indexOf("\n")) >= 0) {
            const line = received.slice(0, index);
            received = received.slice(index + 1);
            try {
              const reply = JSON.parse(line);
              if (reply?.id !== 1) continue;
              return authenticationAccepted(line) ? finish() : finish(new Error("Authentication rejected"));
            } catch {
              return finish(new Error("Invalid reply"));
            }
          }
        });
      } catch {
        finish(new Error("Invalid Butler startup message"));
      }
    });
  });
}
