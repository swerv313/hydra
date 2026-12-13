import type {
  ToolkitResult,
  LegacyRenpyResult,
} from "../../../../shared/toolkit";
import { gamesSublevel, levelKeys } from "@main/level";
import {
  verifiedReceipt,
  managedZipTransfers,
  isZipUninstalling,
} from "../zip-uninstall";
import { samePath } from "../zip-receipt";
import { inspectInstallation } from "./index";
import { failure } from "./registry";

export async function inspectInstalledGame(
  id: unknown,
  operation: unknown
): Promise<ToolkitResult> {
  if (operation !== "detect" && operation !== "scan")
    return failure("invalid", "Invalid toolkit operation.");
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id))
    return failure("invalid", "Invalid Library game.");
  const lock = "custom:" + id;
  if (isZipUninstalling() || managedZipTransfers.size)
    return failure("busy", "Finish other game file operations first.");
  managedZipTransfers.add(lock);
  try {
    const game = await gamesSublevel.get(levelKeys.game("custom", id));
    if (
      !game ||
      game.isDeleted ||
      game.shop !== "custom" ||
      !game.executablePath ||
      !game.itchListing
    )
      return failure("invalid", "Install an itch.io game first.");
    const receipt = await verifiedReceipt(game.executablePath);
    if (!receipt)
      return failure(
        "inaccessible",
        "Hydra could not verify the original installation. Only Hydra-managed Windows installations are supported."
      );
    const result = await inspectInstallation(
      { folder: receipt.folder, executable: receipt.executable },
      operation
    );
    const current = await gamesSublevel.get(levelKeys.game("custom", id));
    const checked = await verifiedReceipt(receipt.executable);
    if (
      !current ||
      current.isDeleted ||
      !current.executablePath ||
      !samePath(current.executablePath, receipt.executable) ||
      checked?.token !== receipt.token
    )
      return failure(
        "changed",
        "The installation changed during the scan. Try again."
      );
    return result;
  } catch {
    return failure(
      "scan-failed",
      "Could not scan this installation safely. No files were changed."
    );
  } finally {
    managedZipTransfers.delete(lock);
  }
}

// Preserve the original IPC payload for callers that only understand Ren’Py.
export async function scanInstalledRenpyGame(
  id: unknown
): Promise<LegacyRenpyResult> {
  const result = await inspectInstalledGame(id, "scan");
  if (!result.ok) return { ok: false, message: result.message };
  if (result.kind !== "scanned" || result.engine !== "renpy")
    return {
      ok: false,
      message: "No Ren’Py game folder was detected inside this installation.",
    };
  return { ok: true, message: result.message, report: result.report };
}
