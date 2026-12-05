import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { SyncIcon } from "@primer/octicons-react";
import { Link } from "../link/link";
import "./auto-update-header.scss";
import type { AppUpdaterEvent } from "@types";

export const releasesPageUrl =
  "https://github.com/swerv313/hydra/releases/latest";

export function AutoUpdateSubHeader() {
  const [isReadyToInstall, setIsReadyToInstall] = useState(false);
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [isAutoInstallAvailable, setIsAutoInstallAvailable] = useState(false);

  const [progress, setProgress] = useState<{ percent: number; speed: number } | null>(null);
  const [failed, setFailed] = useState(false);

  const { t } = useTranslation("header");

  const handleClickInstallUpdate = () => {
    window.electron.restartAndInstallUpdate();
  };

  useEffect(() => {
    const unsubscribeProgress = window.electron.onCustomUpdateStatus((status) => {
      if (status.error) {
        setFailed(true);
        setProgress(null);
      } else if (typeof status.percent === "number") {
        setFailed(false);
        setProgress({ percent: status.percent, speed: status.bytesPerSecond ?? 0 });
      }
    });
    const unsubscribe = window.electron.onAutoUpdaterEvent(
      (event: AppUpdaterEvent) => {
        if (event.type == "update-available") {
          setNewVersion(event.info.version);
          setFailed(false);
        }

        if (event.type == "update-downloaded") {
          setIsReadyToInstall(true);
          setProgress(null);
          setFailed(false);
        }
      }
    );

    window.electron.checkForUpdates().then((isAutoInstallAvailable) => {
      setIsAutoInstallAvailable(isAutoInstallAvailable);
    });

    return () => {
      unsubscribe();
      unsubscribeProgress();
    };
  }, []);

  if (failed && !isReadyToInstall) return <header className="auto-update-sub-header">Update failed. Retry in Settings.</header>;

  if (progress && !isReadyToInstall) return (
    <header className="auto-update-sub-header" style={{ display: "flex", gap: 12, alignItems: "center", padding: "8px 12px" }} role="status">
      <span>Downloading update {newVersion ?? ""}</span>
      <progress aria-label="Update download progress" max={100} value={progress.percent} />
      <span>{Math.round(progress.percent)}% · {(progress.speed / 1048576).toFixed(1)} MiB/s</span>
    </header>
  );

  if (!newVersion) return null;

  if (!isAutoInstallAvailable) {
    return (
      <header className="auto-update-sub-header">
        <Link
          to={releasesPageUrl}
          className="auto-update-sub-header__new-version-link"
        >
          <SyncIcon
            className="auto-update-sub-header__new-version-icon"
            size={12}
          />
          {t("version_available_download", { version: newVersion })}
        </Link>
      </header>
    );
  }

  if (isReadyToInstall) {
    return (
      <header className="auto-update-sub-header">
        <button
          type="button"
          className="auto-update-sub-header__new-version-button"
          onClick={handleClickInstallUpdate}
        >
          <SyncIcon
            className="auto-update-sub-header__new-version-icon"
            size={12}
          />
          {t("version_available_install", { version: newVersion })}
        </button>
      </header>
    );
  }

  return null;
}
