import { app, dialog } from "electron";
import { spawn } from "node:child_process";
import { createConnection, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { basename, isAbsolute, join } from "node:path";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { parseButlerListener } from "./protocol";
import { provisionButler } from "./provision";

type ObjectValue = Record<string, unknown>;
export const objectValue = (v: unknown): ObjectValue => v !== null && typeof v === "object" && !Array.isArray(v) ? v as ObjectValue : {};
export const arrayValue = (v: unknown): ObjectValue[] => Array.isArray(v) ? v.map(objectValue) : [];
type Options = {
  notify?: (method: string, params: ObjectValue) => void;
  prompt?: (method: string, params: ObjectValue) => Promise<ObjectValue>;
};
type Pending = { resolve: (value: ObjectValue) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> };

export class ButlerSession {
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private buffer = "";
  private closed = false;
  constructor(private socket: Socket, private options: Options) {
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      if (this.buffer.length > 8 * 1024 * 1024) return this.close();
      let index: number;
      while ((index = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index + 1);
        try { this.receive(objectValue(JSON.parse(line))); }
        catch { this.close(); return; }
      }
    });
    socket.on("error", () => this.close());
    socket.on("close", () => this.close());
  }

  private send(value: ObjectValue) {
    if (this.closed) throw new Error("Butler connection closed");
    this.socket.write(JSON.stringify(value) + "\n");
  }

  private receive(message: ObjectValue) {
    if (typeof message.method === "string") {
      const method = message.method;
      const params = objectValue(message.params);
      if (message.id === undefined) { this.options.notify?.(method, params); return; }
      const id = message.id;
      void Promise.resolve().then(() => {
        if (!this.options.prompt) throw new Error("Unsupported prompt");
        return this.options.prompt(method, params);
      }).then(result => this.send({ jsonrpc: "2.0", id, result }))
        .catch(() => { if (!this.closed) this.send({ jsonrpc: "2.0", id, error: { code: -32601, message: "Unsupported or cancelled prompt" } }); });
      return;
    }
    if (typeof message.id !== "number") return;
    const item = this.pending.get(message.id);
    if (!item) return;
    this.pending.delete(message.id);
    clearTimeout(item.timer);
    if (message.error || !Object.prototype.hasOwnProperty.call(message, "result")) {
      const error = objectValue(message.error);
      const code = typeof error.code === "number" && Number.isSafeInteger(error.code) ? error.code : null;
      // Never propagate arbitrary Butler error text, URLs, or credentials to the renderer.
      const detail = typeof error.message === "string" ? error.message : "";
      const kind = /\b403\b|forbidden|does not permit|insufficient.scope/i.test(detail) ? "access denied" :
        /\b401\b|unauthori[sz]ed/i.test(detail) ? "authentication rejected" :
        /\b404\b|not found/i.test(detail) ? "not found" : "";
      item.reject(new Error("Butler request failed" + (code === null ? "" : " (RPC " + code + ")") + (kind ? ": " + kind : "")));
    }
    else item.resolve(objectValue(message.result));
  }

  call(method: string, params: ObjectValue = {}, timeout = 60000): Promise<ObjectValue> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error("Butler is disconnected"));
      const id = this.nextId++;
      const item: Pending = { resolve, reject };
      if (timeout > 0) item.timer = setTimeout(() => { this.close(); }, timeout);
      this.pending.set(id, item);
      try { this.send({ jsonrpc: "2.0", id, method, params }); }
      catch { this.close(); }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error("Butler connection interrupted"));
    }
    this.pending.clear();
    this.socket.destroy();
  }
}

let busy = false;
let executablePath: string | undefined;
export function isButlerSelected() { return Boolean(executablePath); }
function configurationPath() { return join(app.getPath("userData"), "itch-butler", "connection.json"); }
function validExecutable(value: unknown): value is string {
  return typeof value === "string" && value.length <= 4096 && isAbsolute(value) &&
    basename(value).toLowerCase() === (process.platform === "win32" ? "butler.exe" : "butler");
}
export async function getButlerConnectionState(allowDownload = true) {
  if (executablePath) return { connected: true, busy, message: "Butler connected." };
  if (busy) return { connected: false, busy, message: "Waiting for Butler." };
  busy = true;
  try {
    try {
      const saved = JSON.parse(await readFile(configurationPath(), "utf8"));
      if (!validExecutable(saved.executablePath) || !(await stat(saved.executablePath)).isFile()) throw new Error("Invalid saved executable");
      await runSession(saved.executablePath, session => session.call("Version.Get"));
      executablePath = saved.executablePath;
      return { connected: true, busy: false, message: "Saved Butler connection restored." };
    } catch { /* First run or unavailable manual executable. */ }
    const automatic = await provisionButler(allowDownload);
    if (!automatic) return { connected: false, busy: false, message: "Select the official Butler executable for this platform." };
    await runSession(automatic, session => session.call("Version.Get"));
    executablePath = automatic;
    return { connected: true, busy: false, message: "Official Butler connected automatically." };
  } catch {
    return { connected: false, busy: false, message: "Automatic Butler setup was unavailable. Retry setup or select an official Butler executable manually." };
  } finally { busy = false; }
}

async function runSession<T>(executable: string, work: (session: ButlerSession) => Promise<T>, options: Options = {}): Promise<T> {
  const directory = join(app.getPath("userData"), "itch-butler");
  await mkdir(directory, { recursive: true });
  const child = spawn(executable, [
    "daemon", "--json", "--transport", "tcp", "--keep-alive",
    "--dbpath", join(directory, "butler.db"), "--address", "https://itch.io",
    "--user-agent", "Hydra-Custom/" + app.getVersion(), "--destiny-pid", String(process.pid),
  ], { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  let session: ButlerSession | undefined;
  const stopped = new Promise<void>(resolve => { child.once("close", () => resolve()); });
  const lines = createInterface({ input: child.stdout });
  try {
    const listener = await new Promise<{ port: number; secret: string }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Butler startup timed out")), 15000);
      const fail = () => { clearTimeout(timer); reject(new Error("Butler failed to start")); };
      child.once("error", fail);
      child.once("exit", fail);
      lines.on("line", line => {
        if (line.length > 65536) return fail();
        try {
          const listener = parseButlerListener(line);
          if (listener) { clearTimeout(timer); resolve(listener); }
        } catch { fail(); }
      });
    });
    const socket = createConnection({ host: "127.0.0.1", port: listener.port });
    session = new ButlerSession(socket, options);
    child.once("exit", () => session?.close());
    if ((await session.call("Meta.Authenticate", { secret: listener.secret }, 15000)).ok !== true) throw new Error("Authentication failed");
    return await work(session);
  } finally {
    session?.close();
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([stopped, new Promise<void>(resolve => { timer = setTimeout(resolve, 5000); })]);
    clearTimeout(timer);
  }
}

export async function withButlerSession<T>(work: (session: ButlerSession) => Promise<T>, options: Options = {}) {
  if (!executablePath || busy) throw new Error("Select Butler first or wait for the active operation.");
  busy = true;
  try { return await runSession(executablePath, work, options); }
  finally { busy = false; }
}

export async function validateProfile(session: ButlerSession, profileId: number) {
  if (!Number.isSafeInteger(profileId) || profileId <= 0) throw new Error("Invalid profile");
  const result = await session.call("Profile.UseSavedLogin", { profileId });
  if (objectValue(result.profile).id !== profileId) throw new Error("Account validation failed");
}

export async function accountRequest(method: "Profile.LoginWithOAuthCode" | "Profile.List" | "Profile.Forget" | "Profile.UseSavedLogin" | "Fetch.GameRecords", params: ObjectValue) {
  return withButlerSession(session => session.call(method, params));
}

export async function checkButlerConnection(): Promise<{ ok: boolean; message: string }> {
  if (busy) return { ok: false, message: "An operation is already running." };
  busy = true;
  try {
    const selection = await dialog.showOpenDialog({
      title: "Select the official Butler executable", properties: ["openFile"],
      ...(process.platform === "win32" ? { filters: [{ name: "Butler executable", extensions: ["exe"] }] } : {}),
    });
    if (selection.canceled || selection.filePaths.length !== 1) return { ok: false, message: "No executable selected." };
    const executable = selection.filePaths[0];
    if (basename(executable).toLowerCase() !== (process.platform === "win32" ? "butler.exe" : "butler")) return { ok: false, message: "Select the official Butler executable." };
    await runSession(executable, session => session.call("Version.Get"));
    executablePath = executable;
    try {
      await writeFile(configurationPath(), JSON.stringify({ executablePath }), { mode: 0o600 });
    } catch {
      return { ok: true, message: "Butler connected for this session; its path could not be saved." };
    }
    return { ok: true, message: "Butler connected. Its location is saved locally." };
  } catch { return { ok: false, message: "Could not connect. Check that Butler is official, current and runnable." }; }
  finally { busy = false; }
}

export async function ownedGamesRequest(profileId: number, offset: number, limit: number) {
  return withButlerSession(async session => {
    await validateProfile(session, profileId);
    return session.call("Fetch.GameRecords", { profileId, source: "owned", offset, limit, fresh: offset === 0 });
  });
}
