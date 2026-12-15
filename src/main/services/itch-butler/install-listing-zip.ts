import { addCustomGameToLibrary } from "@main/events/library/add-custom-game-to-library";
import { prepareItchZip } from "./zip-install";
import { listingArtwork, parseListingMetadata } from "./listing-metadata";
import { captureRelease } from "./release-identity";
import type { ItchListingMetadata, ItchInstalledRelease } from "@types";

export async function registerListingZip(title: string, executable: string, listing?: ItchListingMetadata, release?: ItchInstalledRelease) {
  const artwork = listing ? listingArtwork(listing) : {icon:"",hero:""};
  return addCustomGameToLibrary(listing?.title || title, executable, artwork.icon, "", artwork.hero, listing, release);
}

export async function importListingZip(input: unknown) {
  const metadata = parseListingMetadata(input);
  if (!metadata) return {ok:false as const,message:"Select a valid itch.io catalogue game first."};
  const result = await prepareItchZip();
  if (!result.ok) return result;
  try {
    const game = await registerListingZip(result.title,result.executablePath,metadata,captureRelease(result.archiveName));
    return {ok:true as const,message:"Game installed and ready to play.",objectId:game.objectId,title:game.title};
  } catch {
    return {ok:false as const,message:"Could not register the game. Extracted files were kept; use Add custom game to select its executable."};
  }
}
