import { manageUserCodes } from "../services/itch-butler/engines/user-codes";
import { inspectInstalledGame, scanInstalledRenpyGame } from "../services/itch-butler/engines/installed";
import { importRenpySave, openRenpyProfiles, detectRenpySaves, backupRenpyProfile, getRenpyProfileHistory, manageRenpyProfile, inspectRenpyProfile, renpyProfileFixtureStatus, runRenpyProfileFixture, restoreRenpyProfile, exportRenpyPlayableFixture, scanRenpyGalleryCompatibility, captureRenpyGalleryProfile } from "../services/itch-butler/renpy-toolkit";
import { normalizeDownloadLanguage } from "../services/itch-butler/listing-page-actions";
import { appVersion, defaultDownloadsPath, isStaging } from "@main/constants";
import { ipcMain } from "electron";
import { hasManagedItchZip, uninstallItchZip } from "@main/services/itch-butler/zip-uninstall";
import { prepareItchZip } from "@main/services/itch-butler/zip-install";
import { importListingZip } from "@main/services/itch-butler/install-listing-zip";
import { getItchDiscovery } from "@main/services/itch-butler/discovery";
import { checkButlerConnection, getButlerConnectionState } from "@main/services/itch-butler/connection";
import { runItchOperation, getItchOperationState, cancelItchOperation } from "@main/services/itch-butler/operations";
import { beginItchLogin, listItchAccounts, forgetItchAccount, listOwnedItchGames, getOwnedItchDetails, listInstalledItchLibrary, lookupCatalogueOwnership, rememberCatalogueGameId } from "@main/services/itch-butler/account";
import { ScreenshotService } from "@main/services/screenshot";
import {
  cleanupAchievementSouvenirSync,
  getAchievementSouvenirSyncDetails,
  getAchievementSouvenirSyncStatus,
  retryAchievementSouvenirSync,
} from "@main/services/achievements/grouped-souvenir-worker";

import "./auth";
import "./autoupdater";
import "./big-picture";
import "./catalogue";
import "./chat";
import "./cloud-save";
import "./connectivity";
import "./download-sources";
import "./friends";
import "./hardware";
import "./library";
import "./leveldb";
import "./main-window-controls";
import "./misc";
import "./recompilation";
import "./notifications";
import "./profile";
import "./screenshots";
import "./themes";
import "./torrenting";
import "./user";
import "./user-preferences";
import "./library/transfer-game-files";
import "./emulators";
import "./retroarch";
import "./epic";
import "./screenshot-input";


// General-purpose browser commands, restricted to Hydra's main renderer.
import { WindowManager } from "@main/services/window-manager";
import { chooseOriginalItchArchive } from "@main/services/itch-butler/recover-installed-release";
import { checkItchGameUpdates, setItchInstalledRelease } from "@main/services/itch-butler/game-updates";

const trustedBrowserSender = (event: Electron.IpcMainInvokeEvent) =>
  WindowManager.mainWindow?.webContents === event.sender;
const browserHandler = (action: (...args: any[]) => unknown) =>
  (event: Electron.IpcMainInvokeEvent, ...args: any[]) => {
    if (!trustedBrowserSender(event)) throw new Error("Untrusted browser IPC");
    return action(...args);
  };
ipcMain.handle("itch:renpy-gallery-compatibility",(event,id:unknown)=>{assertItchSender(event);return scanRenpyGalleryCompatibility(id);});
ipcMain.handle("itch:renpy-gallery-capture",(event,id:unknown,origin:unknown)=>{assertItchSender(event);return captureRenpyGalleryProfile(id,origin);});
ipcMain.handle("itch:renpy-restore-profile",(event,id:unknown,profileId:unknown)=>{assertItchSender(event);return restoreRenpyProfile(id,profileId);});
ipcMain.handle("itch:renpy-export-playable-fixture",event=>{assertItchSender(event);return exportRenpyPlayableFixture();});
ipcMain.handle("itch:renpy-profile-fixture-status",event=>{assertItchSender(event);return renpyProfileFixtureStatus();});
ipcMain.handle("itch:renpy-profile-fixture-run",event=>{assertItchSender(event);return runRenpyProfileFixture();});
ipcMain.handle("itch:renpy-inspect-profile",(event,id:unknown,profileId:unknown,compareId?:unknown)=>{assertItchSender(event);return inspectRenpyProfile(id,profileId,compareId);});
ipcMain.handle("itch:renpy-profile-history",(event,id:unknown)=>{assertItchSender(event);return getRenpyProfileHistory(id);});
ipcMain.handle("itch:renpy-manage-profile",(event,id:unknown,profileId:unknown,action:unknown)=>{assertItchSender(event);return manageRenpyProfile(id,profileId,action);});
ipcMain.handle("itch:renpy-detect-saves",(event,id:unknown)=>{assertItchSender(event);return detectRenpySaves(id);});
ipcMain.handle("itch:renpy-backup-profile",(event,id:unknown,location:unknown)=>{assertItchSender(event);return backupRenpyProfile(id,location);});
ipcMain.handle("itch:renpy-import-save",(event,id:unknown)=>{assertItchSender(event);return importRenpySave(id);});
ipcMain.handle("itch:renpy-open-profiles",(event,id:unknown)=>{assertItchSender(event);return openRenpyProfiles(id);});
ipcMain.handle("itch:toolkit-user-codes",(event,request:unknown)=>{assertItchSender(event);return manageUserCodes(request);});
ipcMain.handle("itch:toolkit-inspect", (event, id: unknown, operation: unknown) => {
  assertItchSender(event);
  return inspectInstalledGame(id, operation);
});
ipcMain.handle("itch:renpy-scan",(event,id:unknown)=>{assertItchSender(event);return scanInstalledRenpyGame(id);});
ipcMain.handle("itch:fixture-status",event=>{assertItchSender(event);return WindowManager.getItchUpdateFixture();});
ipcMain.handle("itch:fixture-clear-downloads",event=>{assertItchSender(event);return WindowManager.clearItchUpdateFixtureDownloads();});
ipcMain.handle("itch:fixture-create",event=>{assertItchSender(event);return WindowManager.createItchUpdateFixture();});
ipcMain.handle("itch:fixture-publish",(event,mode:unknown)=>{assertItchSender(event);return WindowManager.publishItchUpdateFixture(mode);});
ipcMain.handle("itch:start-game-update",(event,id:unknown,limit?:unknown)=>{assertItchSender(event);return WindowManager.startItchGameUpdate(id,limit);});
ipcMain.handle("itch:check-game-updates",(event,objectId?:unknown)=>{assertItchSender(event);return checkItchGameUpdates(true,objectId);});
ipcMain.handle("itch:choose-original-archive",async(event,objectId:unknown)=>{assertItchSender(event);if(typeof objectId!=="string"||!/^[0-9a-f-]{36}$/i.test(objectId))return {ok:false,message:"Invalid game."};const result=await chooseOriginalItchArchive();if(!result.ok||!result.release)return {ok:false,message:result.message,filename:result.filename};const saved=await setItchInstalledRelease(objectId,result.release.archiveName,result.release.version,result.release.language);return {...saved,filename:result.release.archiveName};});
ipcMain.handle("itch:set-installed-release",(event,objectId:unknown,filename:unknown,version:unknown,language:unknown)=>{assertItchSender(event);return setItchInstalledRelease(objectId,filename,version,language);});
ipcMain.handle("itch:refresh-installed-screenshots", (event, objectId: unknown) => { assertItchSender(event); return WindowManager.refreshInstalledItchScreenshots(objectId); });
ipcMain.handle("itch:has-managed-zip", (event, objectId: unknown) => { assertItchSender(event); return hasManagedItchZip(objectId); });
ipcMain.handle("itch:uninstall-zip", (event, objectId: unknown) => { assertItchSender(event); return uninstallItchZip(objectId); });
ipcMain.handle("itch:install-downloaded-zip", (event, id?: unknown) => { assertItchSender(event); return WindowManager.installDownloadedItchZip(id); });
ipcMain.handle("itch:start-background-download", (event, listing: unknown, platform: unknown, preferLatest: unknown, language?: unknown,limit?:unknown) => { assertItchSender(event); return WindowManager.startBackgroundItchDownload(listing,platform,preferLatest,language,limit); });
ipcMain.handle("itch:download-limit",(event,value:unknown)=>{assertItchSender(event);return WindowManager.setItchDownloadLimit(value);});
ipcMain.handle("itch:pause-download",(event,id:unknown)=>{assertItchSender(event);return WindowManager.pauseItchBrowserDownload(id);});
ipcMain.handle("itch:resume-download",(event,id:unknown)=>{assertItchSender(event);return WindowManager.resumeItchBrowserDownload(id);});
ipcMain.handle("itch:browser-downloads", event => { assertItchSender(event); return WindowManager.itchBrowserDownloads; });
ipcMain.handle("itch:dismiss-browser-download", (event, id: unknown) => { assertItchSender(event); return WindowManager.dismissItchBrowserDownload(id); });
ipcMain.handle("itch:import-zip", event => { assertItchSender(event); return prepareItchZip(); });
ipcMain.handle("itch:import-listing-zip", (event, listing: unknown) => { assertItchSender(event); return importListingZip(listing); });
ipcMain.handle("itch:enable-browser-download", (event, autoInstall?: unknown, listing?: unknown, scoped?: unknown, direct?: unknown, platform?: unknown, preferLatest?: unknown, language?: unknown) => { assertItchSender(event); const selected = platform === "android" || platform === "macos" || platform === "linux" ? platform : "windows"; return WindowManager.enableEmbeddedItchDownload(autoInstall === true,listing,scoped === true,direct === true,selected,preferLatest === true,normalizeDownloadLanguage(language)); });
ipcMain.handle("itch:cancel-browser-download", (event, id?: unknown) => { assertItchSender(event); return WindowManager.cancelEmbeddedItchDownload(id); });
ipcMain.handle("browser:open", browserHandler((url: string) => WindowManager.openEmbeddedBrowser(url)));
ipcMain.handle("browser:navigate", browserHandler((url: string) => WindowManager.openEmbeddedBrowser(url)));
ipcMain.handle("browser:back", browserHandler(() => WindowManager.embeddedBrowserBack()));
ipcMain.handle("browser:forward", browserHandler(() => WindowManager.embeddedBrowserForward()));
ipcMain.handle("browser:reload", browserHandler(() => WindowManager.embeddedBrowserReload()));
ipcMain.handle("browser:close", browserHandler(() => WindowManager.closeEmbeddedBrowser()));
ipcMain.handle("browser:bounds", browserHandler((bounds: {x:number;y:number;width:number;height:number}) => WindowManager.setEmbeddedBrowserBounds(bounds)));
ipcMain.handle("browser:get-state", browserHandler(() => WindowManager.embeddedBrowserState));

ipcMain.handle("itch:check-butler", (event) => {
  if (!trustedBrowserSender(event) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Untrusted Butler IPC");
  }
  return checkButlerConnection();
});

function assertItchSender(event: Electron.IpcMainInvokeEvent) {
  if (!trustedBrowserSender(event) || event.senderFrame !== event.sender.mainFrame) throw new Error("Untrusted itch IPC");
}
ipcMain.handle("itch:remember-browser-listing", async event => {
  assertItchSender(event);
  const listing = await WindowManager.readEmbeddedItchGameResource();
  return listing && rememberCatalogueGameId(listing.url, listing.id) ? { ok: true, url: listing.url } : { ok: false, message: "No public game ID found on this page. Open the actual itch.io game listing first." };
});
ipcMain.handle("itch:catalogue-ownership", (event, profileId: number, title: unknown, url: unknown) => { assertItchSender(event); return lookupCatalogueOwnership(profileId, title, url); });
ipcMain.handle("itch:discovery", (event, feed: unknown) => { assertItchSender(event); return getItchDiscovery(feed); });
ipcMain.handle("itch:connection-state", event => { assertItchSender(event); return getButlerConnectionState(); });
ipcMain.handle("itch:login", event => { assertItchSender(event); return beginItchLogin(); });
ipcMain.handle("itch:accounts", event => { assertItchSender(event); return listItchAccounts(); });
ipcMain.handle("itch:forget", (event, id: number) => { assertItchSender(event); return forgetItchAccount(id); });
ipcMain.handle("itch:installed-library", (event, preferred: unknown) => { assertItchSender(event); return listInstalledItchLibrary(preferred); });
ipcMain.handle("itch:owned-details", (event, profileId: number, gameId: number) => { assertItchSender(event); return getOwnedItchDetails(profileId, gameId); });
ipcMain.handle("itch:owned-library", (event, id: number, offset: number) => { assertItchSender(event); return listOwnedItchGames(id, offset); });
ipcMain.handle("itch:operation", (event, action, profileId, gameId) => { assertItchSender(event); return runItchOperation(action, profileId, gameId); });
ipcMain.handle("itch:operation-state", event => { assertItchSender(event); return getItchOperationState(); });
ipcMain.handle("itch:operation-cancel", event => { assertItchSender(event); return cancelItchOperation(); });
ipcMain.handle("ping", () => "pong");
ipcMain.handle("getVersion", () => appVersion);
ipcMain.handle("isStaging", () => isStaging);
ipcMain.handle("getDefaultDownloadsPath", () => defaultDownloadsPath);
ipcMain.handle("getScreenshotsPath", () =>
  ScreenshotService.getScreenshotsPath()
);
ipcMain.handle("getAchievementSouvenirSyncStatus", () =>
  getAchievementSouvenirSyncStatus()
);
ipcMain.handle("getAchievementSouvenirSyncDetails", () =>
  getAchievementSouvenirSyncDetails()
);
ipcMain.handle("retryAchievementSouvenirSync", () =>
  retryAchievementSouvenirSync()
);
ipcMain.handle("cleanupAchievementSouvenirSync", () =>
  cleanupAchievementSouvenirSync()
);
ipcMain.handle("getCloudIframeUrl", () =>
  new URL("/cloud", import.meta.env.MAIN_VITE_CHECKOUT_URL).toString()
);
