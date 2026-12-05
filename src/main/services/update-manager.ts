import updater, { UpdateInfo } from "electron-updater";
import { logger, WindowManager } from "@main/services";
import { AppUpdaterEvent, UserPreferences } from "@types";
import { app } from "electron";
import { publishNotificationUpdateReadyToInstall } from "@main/services/notifications";
import { db, levelKeys } from "@main/level";

const { autoUpdater } = updater;
const sendEventsForDebug = false;

export class UpdateManager {
  private static hasNotified = false;
  private static newVersion = "";

  private static mockValuesForDebug() {
    this.sendEvent({ type: "update-available", info: { version: "3.3.1" } });
    this.sendEvent({ type: "update-downloaded" });
  }

  private static sendEvent(event: AppUpdaterEvent) {
    WindowManager.mainWindow?.webContents.send("autoUpdaterEvent", event);
  }

  private static async isAutoInstallEnabled() {
    if (process.platform === "darwin") return false;
    if (process.platform === "win32") {
      return process.env.PORTABLE_EXECUTABLE_FILE == null;
    }

    if (process.platform === "linux") {
      const userPreferences = await db.get<string, UserPreferences | null>(
        levelKeys.userPreferences,
        {
          valueEncoding: "json",
        }
      );

      return userPreferences?.enableAutoInstall === true;
    }

    return false;
  }

  public static async checkForUpdates(manual = false) {
    autoUpdater
      .removeAllListeners()
      .on("error", (error: Error) => {
        logger.error("Custom updater error", error);
        WindowManager.mainWindow?.webContents.send("customUpdateStatus", { error: true });
      })
      .on("download-progress", (progress) => {
        WindowManager.mainWindow?.webContents.send("customUpdateStatus", {
          percent: progress.percent,
          bytesPerSecond: progress.bytesPerSecond,
        });
      })
      .on("update-available", (info: UpdateInfo) => {
        this.sendEvent({ type: "update-available", info });
        this.newVersion = info.version;
      })
      .on("update-downloaded", () => {
        this.sendEvent({ type: "update-downloaded" });

        if (!this.hasNotified) {
          this.hasNotified = true;
          publishNotificationUpdateReadyToInstall(this.newVersion);
        }
      });

    const isAutoInstallAvailable = await this.isAutoInstallEnabled();

    if (app.isPackaged) {
      autoUpdater.autoDownload = isAutoInstallAvailable;
      const check = autoUpdater.checkForUpdates();
      if (manual) {
        const result = await check;
        return result?.isUpdateAvailable
          ? `Update available: ${result.updateInfo.version}`
          : "You are running the latest version.";
      }
      void check.catch((error) => logger.error("Custom update check failed", error));
    } else if (sendEventsForDebug) {
      this.mockValuesForDebug();
    }

    return manual ? "Update checks require an installed build." : isAutoInstallAvailable;
  }
}
