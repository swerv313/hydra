import { app, dialog, shell } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { samePath, inside, isManagedZipRoot } from "./zip-receipt";
import { gamesSublevel, levelKeys } from "@main/level";
import { removeLibraryGame } from "@main/helpers/remove-library-game";
import { isGameRunning } from "@main/services/game-running-state";

type Receipt = { folder: string; executable: string; token: string; archiveName?: string };
const receiptDir = () => join(app.getPath("userData"), "itch-zip-receipts");
const receiptPath = (exe: string) => join(receiptDir(), createHash("sha256").update(exe.toLowerCase()).digest("hex") + ".json");
const markerName = (token: string) => ".hydra-itch-install-" + token;
const validToken = (token: unknown): token is string => typeof token === "string" && /^[0-9a-f-]{36}$/.test(token);
export async function recordZipInstallation(folder: string, executable: string, archiveName?:string) {
  const root = await realpath(folder);
  const exe = await realpath(executable);
  if (!isManagedZipRoot(root,exe)) throw new Error("Invalid installation root");
  const token = randomUUID();
  await mkdir(receiptDir(), { recursive: true });
  await writeFile(join(root,markerName(token)),token,{flag:"wx"});
  await writeFile(receiptPath(exe),JSON.stringify({folder:root,executable:exe,token,archiveName}),{flag:"wx"});
}
export async function verifiedReceipt(exe: string): Promise<Receipt | null> {
  if (process.platform !== "win32") return null;
  try {
    const raw = JSON.parse(await readFile(receiptPath(exe),"utf8")) as Partial<Receipt>;
    if (typeof raw.folder !== "string" || typeof raw.executable !== "string" || !validToken(raw.token) ||
      !samePath(exe,raw.executable) || !isManagedZipRoot(raw.folder,exe)) return null;
    const stat = await lstat(raw.folder);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(await realpath(raw.folder),raw.folder)) return null;
    const executableStat = await lstat(exe);
    if (!executableStat.isFile() || executableStat.isSymbolicLink() || !samePath(await realpath(exe),exe)) return null;
    const marker = join(raw.folder,markerName(raw.token));
    const markerStat = await lstat(marker);
    if (!markerStat.isFile() || markerStat.isSymbolicLink() || markerStat.size !== raw.token.length ||
      await readFile(marker,"utf8") !== raw.token) return null;
    return {folder:raw.folder,executable:raw.executable,token:raw.token,archiveName:typeof raw.archiveName==="string"&&raw.archiveName.length<=240&&!/[\\/:]/.test(raw.archiveName)?raw.archiveName:undefined};
  } catch { return null; }
}
export async function moveZipReceipt(receipt: Receipt, folder: string, executable: string) {
  const root = await realpath(folder);
  const exe = await realpath(executable);
  if (!isManagedZipRoot(root,exe)) throw new Error("Invalid destination installation");
  const marker = join(root,markerName(receipt.token));
  const info = await lstat(marker);
  if (!info.isFile() || info.isSymbolicLink() || info.size !== receipt.token.length || await readFile(marker,"utf8") !== receipt.token) throw new Error("Installation marker missing");
  await writeFile(receiptPath(exe),JSON.stringify({folder:root,executable:exe,token:receipt.token,archiveName:receipt.archiveName}),{flag:"wx"});
  return exe;
}
export async function forgetZipReceipt(exe: string) { await unlink(receiptPath(exe)).catch(()=>{}); }
export async function hasZipReceipt(exe: string) { try { await lstat(receiptPath(exe)); return true; } catch(error) { return (error as NodeJS.ErrnoException).code !== "ENOENT"; } }
async function getCustomGame(objectId: unknown) {
  if (typeof objectId !== "string" || !/^[0-9a-f-]{36}$/i.test(objectId)) return null;
  const game = await gamesSublevel.get(levelKeys.game("custom",objectId));
  return game && !game.isDeleted && game.shop === "custom" && game.executablePath ? game : null;
}
export async function hasManagedItchZip(objectId: unknown) {
  try {
    const game = await getCustomGame(objectId);
    return Boolean(game?.executablePath && await verifiedReceipt(game.executablePath));
  } catch { return false; }
}
export const managedZipTransfers = new Set<string>();
let uninstalling = false;
export const isZipUninstalling = () => uninstalling;
export async function uninstallItchZip(objectId: unknown) {
  if (uninstalling || managedZipTransfers.size) return {ok:false,message:"An archive transfer or uninstall is running. Try again when it finishes."};
  uninstalling = true;
  try {
    const game = await getCustomGame(objectId);
    if (!game?.executablePath) return {ok:false,message:"No installed custom game found."};
    const receipt = await verifiedReceipt(game.executablePath);
    if (!receipt) return {ok:false,message:"Hydra cannot verify the original installation folder. No files were removed."};
    const assertSafe = async () => {
      const current = await getCustomGame(game.objectId);
      if (!current?.executablePath || !samePath(current.executablePath,receipt.executable) ||
        isGameRunning(game.objectId,"custom")) throw new Error("Close the game before uninstalling, and retry.");
      const checked = await verifiedReceipt(current.executablePath);
      if (!checked || checked.token !== receipt.token) throw new Error("Installation folder changed. No files were removed.");
      const games = await gamesSublevel.values().all();
      if (games.some(other => !other.isDeleted && (other.shop !== "custom" || other.objectId !== game.objectId) &&
          other.executablePath && (inside(receipt.folder,other.executablePath) || samePath(receipt.folder,other.executablePath)))) throw new Error("Another library game uses this folder. No files were removed.");
    };
    await assertSafe();
    const confirm = await dialog.showMessageBox({type:"warning",title:"Uninstall itch.io game",message:"Uninstall " + game.title + "?",detail:"Move only this installation folder to the Recycle Bin and remove its library entry:\n" + receipt.folder + "\n\nSaves stored in this folder will also be moved. Back up important saves first. The original archive is not removed.",buttons:["Cancel","Uninstall"],defaultId:0,cancelId:0,noLink:true});
    if (confirm.response !== 1) return {ok:false,message:"Uninstall cancelled."};
    await assertSafe();
    // Do not fall back to permanent recursive deletion if the Recycle Bin is unavailable.
    await shell.trashItem(receipt.folder);
    try {
      await removeLibraryGame("custom",game.objectId);
      await unlink(receiptPath(receipt.executable)).catch(()=>{});
      return {ok:true,message:"Game uninstalled. Installation moved to the Recycle Bin; original archive kept."};
    } catch { return {ok:false,message:"Files moved to the Recycle Bin, but the library entry could not be removed. Remove the entry manually."}; }
  } catch(error) {
    const safe = error instanceof Error && ["Close the game before uninstalling, and retry.","Installation folder changed. No files were removed.","Another library game uses this folder. No files were removed."].includes(error.message);
    return {ok:false,message:safe && error instanceof Error ? error.message : "Could not move the installation to the Recycle Bin. Close the game and check folder permissions."};
  } finally { uninstalling = false; }
}
