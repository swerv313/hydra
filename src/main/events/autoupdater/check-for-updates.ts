import { registerEvent } from "../register-event";
import { UpdateManager } from "@main/services/update-manager";

const checkForUpdates = async (_event: Electron.IpcMainInvokeEvent, manual = false) => {
  return UpdateManager.checkForUpdates(manual);
};

registerEvent("checkForUpdates", checkForUpdates);
