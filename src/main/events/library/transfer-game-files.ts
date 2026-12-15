import path from "node:path";
import { shell } from "electron";
import { isGameRunning } from "@main/services/game-running-state";
import { verifiedReceipt, hasZipReceipt, moveZipReceipt, forgetZipReceipt, managedZipTransfers, isZipUninstalling } from "@main/services/itch-butler/zip-uninstall";
import { planZipTransfer, copyZipTransfer } from "@main/services/itch-butler/zip-transfer-files";
import { inside, samePath } from "@main/services/itch-butler/zip-receipt";
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { registerEvent } from "../register-event";
import { gamesSublevel, downloadsSublevel, levelKeys } from "@main/level";
import { updateGameExecutablePath } from "@main/helpers/update-executable-path";
import { findGameRootFromExe } from "../helpers/find-game-root";
import { getDirectorySize } from "../helpers/get-directory-size";
import { WindowManager } from "@main/services/window-manager";
import type { GameShop, LibraryGame } from "@types";

// ── Helpers ─────────────────────────────────────────────────────────────────
function send(
  event: string,
  shop: GameShop,
  objectId: string,
  ...args: unknown[]
) {
  WindowManager.mainWindow?.webContents.send(event, shop, objectId, ...args);
}

// ── State ───────────────────────────────────────────────────────────────────
const activeTransfers = new Map<
  string,
  {
    cancelled: boolean;
    currentStreams: Set<{ destroy(): void }>;
    pendingRejects: Array<(error: Error) => void>;
  }
>();

// ── Steam‑style copy engine ─────────────────────────────────────────────────
class SteamCopyEngine {
  private bytesCopied = 0;
  private readonly totalSize: number;
  private readonly startTime: number;
  private lastReportTime = 0;
  private readonly REPORT_INTERVAL = 100;
  private readonly BLOCK_SIZE = 1024 * 1024;
  private readonly CONCURRENCY = 8; //4 default - 8 performance/faster

  constructor(
    private readonly id: string,
    private readonly shop: GameShop,
    private readonly objectId: string,
    totalSize: number
  ) {
    this.totalSize = totalSize;
    this.startTime = Date.now();
  }

  private reportProgress() {
    const now = Date.now();
    if (now - this.lastReportTime < this.REPORT_INTERVAL) return;
    this.lastReportTime = now;

    const elapsedSec = (now - this.startTime) / 1000;
    const speedMBps =
      elapsedSec > 0 ? this.bytesCopied / elapsedSec / 1_048_576 : 0;
    const remaining = this.totalSize - this.bytesCopied;
    const etaSeconds = speedMBps > 0 ? remaining / (speedMBps * 1_048_576) : 0;
    const progress = this.bytesCopied / Math.max(this.totalSize, 1);

    send("on-game-transfer-progress", this.shop, this.objectId, progress, {
      speed: Math.max(0, speedMBps),
      eta: Math.ceil(etaSeconds),
      transferred: this.bytesCopied,
      total: this.totalSize,
    });
  }

  private addBytes(bytes: number) {
    this.bytesCopied += bytes;
    this.reportProgress();
  }

  async moveGame(src: string, dest: string): Promise<void> {
    await fs.mkdir(dest, { recursive: true });
    await this.copyDirectory(src, dest);
    await fs.rm(src, { recursive: true, force: true }).catch(() => {});
  }

  private async copyDirectory(srcDir: string, destDir: string): Promise<void> {
    const entries = await fs.readdir(srcDir, { withFileTypes: true });

    const files = entries.filter((e) => e.isFile());
    const dirs = entries.filter((e) => e.isDirectory());

    for (let i = 0; i < files.length; i += this.CONCURRENCY) {
      await this.checkCancelled();

      const batch = files.slice(i, i + this.CONCURRENCY);
      await Promise.all(
        batch.map((file) =>
          this.copyFileWithProgress(
            path.join(srcDir, file.name),
            path.join(destDir, file.name)
          )
        )
      );
    }

    for (const dir of dirs) {
      await this.checkCancelled();

      const srcPath = path.join(srcDir, dir.name);
      const destPath = path.join(destDir, dir.name);
      await fs.mkdir(destPath, { recursive: true });
      await this.copyDirectory(srcPath, destPath);
    }
  }

  private async checkCancelled(): Promise<void> {
    const state = activeTransfers.get(this.id);
    if (state?.cancelled) throw new Error("cancelled");
  }

  private copyFileWithProgress(
    srcFile: string,
    destFile: string
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const state = activeTransfers.get(this.id);

      if (!state || state.cancelled) {
        return reject(new Error("cancelled"));
      }

      state.pendingRejects.push(reject);

      const readStream = createReadStream(srcFile, {
        highWaterMark: this.BLOCK_SIZE,
      });
      const writeStream = createWriteStream(destFile);

      const streamRef = {
        destroy() {
          readStream.destroy();
          writeStream.destroy();
        },
      };
      state.currentStreams.add(streamRef);

      const cleanup = () => {
        const idx = state.pendingRejects.indexOf(reject);
        if (idx !== -1) state.pendingRejects.splice(idx, 1);
        state.currentStreams.delete(streamRef);
      };

      readStream.on("data", (chunk: string | Buffer) => {
        this.addBytes(Buffer.byteLength(chunk));
      });

      readStream.on("close", () => {
        if (!state.cancelled) return;
        cleanup();
        reject(new Error("cancelled"));
      });

      readStream.on("error", (err) => {
        cleanup();
        reject(err);
      });
      writeStream.on("error", (err) => {
        cleanup();
        reject(err);
      });
      writeStream.on("finish", () => {
        cleanup();
        resolve();
      });

      readStream.pipe(writeStream);
    });
  }
}

// ── Helper functions for transfer validation ────────────────────────────────
interface GameWithExecutable extends LibraryGame {
  executablePath: string;
}

async function validateGameExists(
  shop: GameShop,
  objectId: string
): Promise<GameWithExecutable | null> {
  const gameKey = levelKeys.game(shop, objectId);
  try {
    const game = (await gamesSublevel.get(gameKey)) as LibraryGame | undefined;
    if (game?.executablePath) {
      return game as GameWithExecutable;
    }
    return null;
  } catch {
    return null;
  }
}

async function validateGameRoot(
  game: GameWithExecutable
): Promise<
  { valid: true; gameRoot: string } | { valid: false; error: string }
> {
  const gameRoot = await findGameRootFromExe(game.executablePath).catch(
    () => null
  );
  if (!gameRoot) {
    return { valid: false, error: "Cannot determine game root folder" };
  }

  return { valid: true, gameRoot };
}

async function validateDestination(
  gameRoot: string,
  _destParent: string,
  targetRoot: string
) {
  const normalizePath = (value: string) =>
    process.platform === "win32" ? value.toLowerCase() : value;

  const resolvedGameRoot = normalizePath(path.resolve(gameRoot));
  const resolvedTargetRoot = normalizePath(path.resolve(targetRoot));

  if (resolvedGameRoot === resolvedTargetRoot) {
    return { valid: false, error: "Game is already in this location" };
  }

  if (resolvedTargetRoot.startsWith(`${resolvedGameRoot}${path.sep}`)) {
    return { valid: false, error: "Destination is inside source folder" };
  }

  try {
    await fs.stat(targetRoot);
    return {
      valid: false,
      error: "Destination folder already exists",
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      return {
        valid: false,
        error: "Cannot access destination folder",
      };
    }
  }

  return { valid: true };
}

async function checkDiskSpace(destParent: string, requiredSize: number) {
  try {
    if (typeof (fs as any).statfs === "function") {
      const stats = await (fs as any).statfs(destParent);
      const available = stats.bfree * stats.bsize;
      if (available < requiredSize) {
        return {
          hasSpace: false,
          error: "not_enough_space" as const,
          needed: requiredSize,
          available,
        };
      }
    }
  } catch {
    // Proceed without check if unavailable
  }

  return { hasSpace: true };
}

async function updateDatabaseAfterTransfer(
  game: GameWithExecutable,
  gameKey: string,
  newExePath: string,
  gameSize: number,
  targetRoot: string
) {
  const installedSizeInBytes = game.installedSizeInBytes ?? gameSize;

  await gamesSublevel.put(gameKey, {
    ...updateGameExecutablePath(game, newExePath),
    installedSizeInBytes,
  });

  const download = await downloadsSublevel.get(gameKey).catch(() => null);
  if (download) {
    await downloadsSublevel
      .put(gameKey, {
        ...download,
        downloadPath: path.dirname(targetRoot),
        folderName: path.basename(targetRoot),
      })
      .catch(() => {});
  }
}

async function cleanupOnError(id: string, targetRoot: string) {
  await fs.rm(targetRoot, { recursive: true, force: true }).catch(() => {});
  activeTransfers.delete(id);
}

async function transferManagedZip(game: GameWithExecutable, destParent: string, receipt: NonNullable<Awaited<ReturnType<typeof verifiedReceipt>>>) {
  const {shop,objectId} = game;
  const id = levelKeys.game(shop,objectId);
  const controller = new AbortController();
  const state = activeTransfers.get(id)!;
  state.currentStreams.add({destroy:()=>controller.abort()});
  if (state.cancelled) controller.abort();
  let target: string | undefined;
  let newExe: string | undefined;
  let receiptCreated = false;
  let committed = false;
  const check = async () => {
    controller.signal.throwIfAborted();
    const latest = await gamesSublevel.get(id);
    if (!latest || latest.isDeleted || !latest.executablePath || !samePath(latest.executablePath,receipt.executable) || isGameRunning(objectId,shop)) throw new Error("Close the game before transferring and retry.");
    const verified = await verifiedReceipt(latest.executablePath);
    if (!verified || verified.token !== receipt.token) throw new Error("Original installation folder changed.");
    const games = await gamesSublevel.values().all();
    if (games.some(other => !other.isDeleted && (other.shop !== shop || other.objectId !== objectId) && other.executablePath && inside(receipt.folder,other.executablePath))) throw new Error("Another library game uses this installation.");
    return latest;
  };
  try {
    if (isZipUninstalling() || managedZipTransfers.size) throw new Error("Another ZIP transfer or uninstall is running.");
    managedZipTransfers.add(id);
    await check();
    if (typeof destParent !== "string" || !path.isAbsolute(destParent)) throw new Error("Choose a valid destination folder.");
    const candidateParent = path.resolve(destParent);
    if (inside(receipt.folder,candidateParent) || samePath(receipt.folder,candidateParent)) throw new Error("Destination is inside source folder");
    await fs.mkdir(candidateParent,{recursive:true});
    const parent = await fs.realpath(candidateParent);
    if (!samePath(parent,candidateParent) || inside(receipt.folder,parent) || samePath(receipt.folder,parent)) throw new Error("Destination is inside source folder or uses a link.");
    const destination = path.join(parent,path.basename(receipt.folder));
    if (samePath(destination,receipt.folder) || inside(receipt.folder,destination)) throw new Error("Game is already in this location");
    send("on-game-transfer-progress",shop,objectId,0,{speed:0,eta:0,transferred:0,total:0});
    const plan = await planZipTransfer(receipt.folder,controller.signal);
    const space = await checkDiskSpace(parent,plan.total);
    if (!space.hasSpace) {
      send("on-game-transfer-error",shop,objectId,"not_enough_space");
      return {ok:false,error:space.error,needed:space.needed,available:space.available};
    }
    await check();
    // Exclusive mkdir: never overwrite or clean up an existing destination.
    await fs.mkdir(destination);
    target = destination;
    const started = Date.now();
    let last = 0;
    await copyZipTransfer(receipt.folder,target,plan,controller.signal,copied=>{
      const now = Date.now();
      if (now-last < 100 && copied !== plan.total) return;
      last = now;
      const speed = copied / Math.max(0.001,(now-started)/1000);
      send("on-game-transfer-progress",shop,objectId,Math.min(0.99,copied/Math.max(1,plan.total)),{speed:speed/1048576,eta:Math.ceil((plan.total-copied)/Math.max(1,speed)),transferred:copied,total:plan.total});
    });
    await check();
    newExe = await moveZipReceipt(receipt,target,path.join(target,path.relative(receipt.folder,receipt.executable)));
    receiptCreated = true;
    const latest = await check();
    controller.signal.throwIfAborted();
    await gamesSublevel.put(id,{...updateGameExecutablePath(latest,newExe),installedSizeInBytes:plan.total});
    committed = true;
    // Keep the source until the new path and its uninstall receipt are committed.
    let warning: string | undefined;
    try { await shell.trashItem(receipt.folder); await forgetZipReceipt(receipt.executable); }
    catch { warning = "Game transferred, but the original folder could not be moved to the Recycle Bin. It was kept."; }
    send("on-game-transfer-progress",shop,objectId,1,{speed:0,eta:0,transferred:plan.total,total:plan.total});
    send("on-game-transfer-complete",shop,objectId,newExe);
    return {ok:true,newExePath:newExe,warning};
  } catch(error) {
    if (!committed) {
      if (receiptCreated && newExe) await forgetZipReceipt(newExe);
      if (target) {
        // Only remove the exclusive folder created by this operation, never the source.
        const stat = await fs.lstat(target).catch(()=>null);
        if (stat?.isDirectory() && !stat.isSymbolicLink() && samePath(await fs.realpath(target).catch(()=>""),target)) await fs.rm(target,{recursive:true,force:true}).catch(()=>{});
      }
    }
    const msg = controller.signal.aborted ? "Transfer cancelled" : error instanceof Error ? error.message : "Transfer failed";
    send(controller.signal.aborted ? "on-game-transfer-cancelled" : "on-game-transfer-error",shop,objectId,msg);
    return {ok:false,error:msg};
  } finally { managedZipTransfers.delete(id); activeTransfers.delete(id); }
}

// ── MAIN TRANSFER EVENT ─────────────────────────────────────────────────────
registerEvent(
  "transferGameFiles",
  async (_event, shop: GameShop, objectId: string, destParent: string) => {
    const id = `${shop}:${objectId}`;
    if (activeTransfers.has(id)) return {ok:false,error:"Transfer already running"};
    if (isGameRunning(objectId,shop)) return {ok:false,error:"Close the game before transferring."};
    activeTransfers.set(id, {
      cancelled: false,
      currentStreams: new Set(),
      pendingRejects: [],
    });

    // Validate game exists and has executable path
    const game = await validateGameExists(shop, objectId);
    if (!game) {
      activeTransfers.delete(id);
      return { ok: false, error: "Game not found or has no executable path" };
    }

    if (shop === "custom") {
      const receipt = await verifiedReceipt(game.executablePath);
      if (receipt) return transferManagedZip(game,destParent,receipt);
      if (await hasZipReceipt(game.executablePath)) { activeTransfers.delete(id); return {ok:false,error:"Cannot verify the ZIP installation folder. No files were moved."}; }
    }

    // Validate game root
    const rootValidation = await validateGameRoot(game);
    if (!rootValidation.valid) {
      activeTransfers.delete(id);
      return { ok: false, error: rootValidation.error };
    }
    const gameRoot: string = rootValidation.gameRoot;

    const folderName = path.basename(gameRoot);
    const targetRoot = path.join(destParent, folderName);

    // Validate destination
    const destValidation = await validateDestination(
      gameRoot,
      destParent,
      targetRoot
    );
    if (!destValidation.valid) {
      activeTransfers.delete(id);
      return { ok: false, error: destValidation.error };
    }

    // Send initial progress
    send("on-game-transfer-progress", shop, objectId, 0, {
      speed: 0,
      eta: 0,
      transferred: 0,
      total: 0,
    });

    const gameSize = await getDirectorySize(gameRoot);

    // Check disk space
    const spaceCheck = await checkDiskSpace(destParent, gameSize);
    if (!spaceCheck.hasSpace) {
      activeTransfers.delete(id);
      send("on-game-transfer-error",shop,objectId,"not_enough_space");
      return {
        ok: false,
        error: spaceCheck.error,
        needed: spaceCheck.needed,
        available: spaceCheck.available,
      };
    }

    try { await fs.mkdir(destParent, { recursive: true }); } catch { activeTransfers.delete(id); send("on-game-transfer-error",shop,objectId,"Cannot create destination folder"); return {ok:false,error:"Cannot create destination folder"}; }

    const engine = new SteamCopyEngine(id, shop, objectId, gameSize);

    try {
      await engine.moveGame(gameRoot, targetRoot);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unknown error";
      await cleanupOnError(id, targetRoot);

      if (msg === "cancelled") {
        send("on-game-transfer-cancelled", shop, objectId);
        return { ok: false, error: "Transfer cancelled" };
      }

      send("on-game-transfer-error", shop, objectId, msg);
      return { ok: false, error: msg };
    }

    const relExe = path.relative(gameRoot, game.executablePath);
    const newExePath = path.join(targetRoot, relExe);
    const gameKey = levelKeys.game(shop, objectId);

    try {
      await updateDatabaseAfterTransfer(
        game,
        gameKey,
        newExePath,
        gameSize,
        targetRoot
      );
    } catch {
      activeTransfers.delete(id);
      send(
        "on-game-transfer-error",
        shop,
        objectId,
        "Failed to update database"
      );
      return { ok: false, error: "Failed to update database" };
    }

    activeTransfers.delete(id);
    send("on-game-transfer-complete", shop, objectId, newExePath);
    return { ok: true, newExePath };
  }
);

// ── CANCEL ────────────────────────────────────────────────────────────────────
registerEvent(
  "cancelGameTransfer",
  async (_e, shop: GameShop, objectId: string) => {
    const s = activeTransfers.get(`${shop}:${objectId}`);
    if (s) {
      s.cancelled = true;
      s.currentStreams.forEach((stream) => stream.destroy());
      s.currentStreams.clear();
      s.pendingRejects.forEach((reject) => reject(new Error("cancelled")));
      s.pendingRejects = [];
    }
  }
);
