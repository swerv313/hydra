import { gamesSublevel, levelKeys } from "@main/level";
import { managedZipTransfers } from "@main/services/itch-butler/zip-uninstall";
import { registerEvent } from "../register-event";
import { GameShop } from "@types";
import { launchGame } from "@main/helpers";
import {
  parseEpicLaunchOptions,
  parseEpicManagedObjectId,
} from "../epic/managed-ipc-contract";
import { assertTrustedEpicSender } from "../epic/assert-trusted-sender";

const openGame = async (
  event: Electron.IpcMainInvokeEvent,
  shop: GameShop,
  objectId: string,
  executablePath: string,
  launchOptions?: string | null,
  epicOptions?: unknown
) => {
  if (shop === "epic" || epicOptions !== undefined) {
    assertTrustedEpicSender(event, true);
    if (shop !== "epic") throw new Error("epic-launch-invalid-store");
    objectId = parseEpicManagedObjectId(objectId);
  }
  if(shop==="custom"){
    const game=await gamesSublevel.get(levelKeys.game(shop,objectId));
    if(game?.itchUpdateFixture)throw Error("The Hydra update test fixture is not a playable game. Use the Update testing panel to verify it.");
  }
  if (managedZipTransfers.has(`${shop}:${objectId}`)) throw new Error("Game transfer is in progress.");
  await launchGame({
    shop,
    objectId,
    executablePath,
    launchOptions,
    ...parseEpicLaunchOptions(epicOptions),
  });
};

registerEvent("openGame", openGame);
