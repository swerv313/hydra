import { canonicalGameUrl } from "./discovery-metadata.js";

type LocalGame = {shop:string;isDeleted:boolean;executablePath?:string|null;itchListing?:{url:string}};
type Job = {id:string;phase:string;listingUrl?:string;zipReady:boolean};

export const activeDownload = (job: Job) => ["downloading","paused","interrupted","confirming","extracting","detecting","registering"].includes(job.phase);

export const waitingDownload = (job: Job) => job.phase === "queued" || job.phase === "starting";

export function installedCatalogueGame<T extends LocalGame>(games: readonly T[], url: string) {
  const identity = canonicalGameUrl(url);
  if (!identity) return undefined;
  return games.find(game=>game.shop==="custom" && !game.isDeleted && !!game.executablePath && game.itchListing && canonicalGameUrl(game.itchListing.url)===identity);
}

export function catalogueInstallState<T extends LocalGame,J extends Job>(games: readonly T[], jobs: readonly J[], url: string) {
  const game = installedCatalogueGame(games,url);
  const identity = canonicalGameUrl(url);
  const job = identity ? jobs.find(job=>job.listingUrl && canonicalGameUrl(job.listingUrl)===identity && (activeDownload(job)||waitingDownload(job)||job.zipReady)) : undefined;
  const busy = jobs.some(activeDownload);
  const installBusy = jobs.some(job=>["confirming","extracting","detecting","registering"].includes(job.phase));
  const queueBusy = busy || jobs.some(job=>waitingDownload(job)||job.zipReady);
  const queueFull = jobs.filter(job=>job.phase==="queued").length >= 5;
  if (job && waitingDownload(job)) return {kind:"queued" as const,game,job,busy,installBusy,queueBusy,queueFull};
  if (job && activeDownload(job)) return {kind:["downloading","paused","interrupted"].includes(job.phase) ? "downloading" as const : "installing" as const,game,job,busy,installBusy,queueBusy,queueFull};
  if (game) return {kind:"play" as const,game,job,busy,installBusy,queueBusy,queueFull};
  if (job?.zipReady) return {kind:"ready" as const,game,job,busy,installBusy,queueBusy,queueFull};
  return {kind:"install" as const,game,job,busy,installBusy,queueBusy,queueFull};
}

export function canRequestCatalogueInstall(state: {kind:string;busy:boolean;installBusy:boolean;queueBusy:boolean;queueFull:boolean}, background:boolean) {
  if (state.kind === "ready") return !state.installBusy;
  if (state.kind !== "install") return true;
  return background ? !state.queueFull : !state.queueBusy;
}
