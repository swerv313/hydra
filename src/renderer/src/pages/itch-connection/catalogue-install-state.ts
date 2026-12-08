import { canonicalGameUrl } from "./discovery-metadata.js";

type LocalGame = {shop:string;isDeleted:boolean;executablePath?:string|null;itchListing?:{url:string}};
type Job = {id:string;phase:string;listingUrl?:string;zipReady:boolean};

export const activeDownload = (job: Job) => ["downloading","interrupted","confirming","extracting","detecting","registering"].includes(job.phase);

export function installedCatalogueGame<T extends LocalGame>(games: readonly T[], url: string) {
  const identity = canonicalGameUrl(url);
  if (!identity) return undefined;
  return games.find(game=>game.shop==="custom" && !game.isDeleted && !!game.executablePath && game.itchListing && canonicalGameUrl(game.itchListing.url)===identity);
}

export function catalogueInstallState<T extends LocalGame,J extends Job>(games: readonly T[], jobs: readonly J[], url: string) {
  const game = installedCatalogueGame(games,url);
  const identity = canonicalGameUrl(url);
  const job = identity ? jobs.find(job=>job.listingUrl && canonicalGameUrl(job.listingUrl)===identity && (activeDownload(job)||job.zipReady)) : undefined;
  const busy = jobs.some(activeDownload);
  if (job && activeDownload(job)) return {kind:["downloading","interrupted"].includes(job.phase) ? "downloading" as const : "installing" as const,game,job,busy};
  if (game) return {kind:"play" as const,game,job,busy};
  if (job?.zipReady) return {kind:"ready" as const,game,job,busy};
  return {kind:"install" as const,game,job,busy};
}
