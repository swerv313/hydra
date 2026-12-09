import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useLibrary } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import { readDownloadLanguage } from "../itch-connection/download-preferences";
import "./embedded-browser.scss";
import "../../components/hydra-custom-buttons.css";

type BrowserState = {
  url: string; title: string; loading: boolean;
  canGoBack: boolean; canGoForward: boolean; error?: string;
  downloadArmed?: boolean; downloadActive?: boolean; downloadMessage?: string; downloadedZipReady?: boolean;
  downloadAutoInstallArmed?: boolean; downloadAutoInstallActive?: boolean; autoInstallZipId?: string; preparingItchZip?: boolean;
  itchDownloadJob?: Awaited<ReturnType<typeof window.electron.getItchBrowserDownloads>>[number];
};

export function EmbeddedBrowser() {
  const navigate = useNavigate();
  const { updateLibrary } = useLibrary();
  const location = useLocation();
  const listingUrl = (location.state as { url?: unknown } | null)?.url;
  const listing = (location.state as {listing?: import("@types").ItchListingMetadata} | null)?.listing;
  const startInstall = (location.state as {startInstall?: unknown} | null)?.startInstall === true;
  const manualOnly = (location.state as {manualOnly?: unknown} | null)?.manualOnly === true;
  const rawPlatform = (location.state as {downloadPlatform?: unknown} | null)?.downloadPlatform;
  const downloadPlatform = rawPlatform === "android" || rawPlatform === "macos" || rawPlatform === "linux" ? rawPlatform : "windows";
  const preferLatest = (location.state as {preferLatest?: unknown} | null)?.preferLatest === true;
  const downloadLanguage = readDownloadLanguage((location.state as {downloadLanguage?: unknown} | null)?.downloadLanguage);
  const installedObjectId = (location.state as {installedObjectId?: unknown} | null)?.installedObjectId;
  const requestedReturn = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const returnTo = requestedReturn === "/itch-connection" || requestedReturn === "/itch-catalogue" ? requestedReturn : "/external-games";
  const initialUrl = typeof listingUrl === "string" ? listingUrl : "https://itch.io";
  const viewport = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState(initialUrl);
  const [state, setState] = useState<BrowserState>({
    url: "", title: "", loading: false, canGoBack: false, canGoForward: false,
  });
  const [message, setMessage] = useState("");
  const [readingListing, setReadingListing] = useState(false);
  const [installing, setInstalling] = useState(false);
  const installLock = useRef(false);
  const observedJob = useRef<string | undefined>(undefined);
  const mounted = useRef(false);
  const [enabling, setEnabling] = useState(false);
  const [startingInstall,setStartingInstall] = useState(startInstall);
  const enablingLock = useRef(false);
  const busy = installing || startingInstall || Boolean(state.preparingItchZip);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const installZip = useCallback(async () => {
    if (installLock.current) return;
    installLock.current = true; setInstalling(true); setMessage("Preparing archive installation…");
    try {
      const result = await window.electron.installDownloadedItchZip(state.itchDownloadJob?.id);
      if (!result.ok) { if (mounted.current) setMessage(result.message); return; }
      await updateLibrary();
    } catch { if (mounted.current) setMessage("Could not install the archive. Check Downloads for details."); }
    finally { installLock.current = false; if (mounted.current) setInstalling(false); }
  }, [state.itchDownloadJob?.id, updateLibrary]);
  useEffect(() => {
    const job = state.itchDownloadJob;
    if (!job) return;
    if (job.phase !== "installed") { observedJob.current = job.id; return; }
    if (observedJob.current !== job.id || !job.objectId) return;
    observedJob.current = undefined;
    void updateLibrary().then(() => {
      if (mounted.current) navigate(buildGameDetailsPath({shop:"custom",objectId:job.objectId!,title:job.title}));
    }).catch(()=>{});
  }, [state.itchDownloadJob, navigate, updateLibrary]);
  async function enableDownload(autoInstall: boolean) {
    if (enablingLock.current || installLock.current || startingInstall) return;
    enablingLock.current = true;
    setEnabling(true); setMessage("");
    try { const result = await window.electron.enableItchBrowserDownload(autoInstall && downloadPlatform==="windows",listing,startInstall,false,downloadPlatform,preferLatest,downloadLanguage); if (!result.ok) setMessage(result.message); }
    catch { setMessage("Unable to enable download."); }
    finally { enablingLock.current = false; if (mounted.current) setEnabling(false); }
  }
  async function refreshScreenshots() {
    if (typeof installedObjectId !== "string" || readingListing || state.loading || busy) return;
    setReadingListing(true); setMessage("");
    try {
      const result = await window.electron.refreshInstalledItchScreenshots(installedObjectId);
      if (!result.ok) { setMessage(result.message); return; }
      await updateLibrary();
      navigate(buildGameDetailsPath({shop:"custom",objectId:installedObjectId,title:result.title}));
    } catch { setMessage("Could not refresh screenshots. Existing artwork was kept."); }
    finally { if (mounted.current) setReadingListing(false); }
  }
  async function useListing() {
    if (readingListing || state.loading) return;
    setReadingListing(true); setMessage("");
    try {
      const result = await window.electron.rememberItchBrowserListing();
      if (result.ok) navigate("/itch-catalogue", { state: { reopenListing: result.url } });
      else setMessage(result.message);
    } catch { setMessage("Could not read the public game identifier."); }
    finally { setReadingListing(false); }
  }

  useEffect(() => {
    const requestedUrl = typeof listingUrl === "string" ? listingUrl : null;
    let active = true;
    const unsubscribe = window.electron.onBrowserState((next) => {
      if (!active) return;
      setState(next);
      if (next.url) setAddress(next.url);
    });
    void window.electron.browserGetState().then((current) => {
      if (!active) return;
      setState(current);
      if (requestedUrl) {
        setAddress(requestedUrl);
        void (async () => {
          try {
            await window.electron.browserOpen(requestedUrl);
            if (!active || !startInstall || !listing) return;
            const current = await window.electron.browserGetState();
            if (!active) return;
            if (current.error || current.downloadActive || current.preparingItchZip) { setMessage(current.error || "Another download or installation is running. Open Downloads."); return; }
            const result = await window.electron.enableItchBrowserDownload(downloadPlatform === "windows",listing,true,!manualOnly,downloadPlatform,preferLatest,downloadLanguage);
            if (active && !result.ok) setMessage(result.message);
          } catch { if (active) setMessage("Could not prepare the official download. Try again."); }
          finally { if (active) setStartingInstall(false); }
        })();
      } else if (current.url) {
        setAddress(current.url);
      } else {
        void window.electron.browserOpen("https://itch.io").catch((error) => setMessage(String(error)));
      }
    });
    const element = viewport.current;
    if (!element) return () => { active = false; unsubscribe(); void window.electron.browserClose(); };
    const updateBounds = () => {
      const rect = element.getBoundingClientRect();
      void window.electron.browserSetBounds({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    };
    const observer = new ResizeObserver(updateBounds);
    observer.observe(element);
    window.addEventListener("resize", updateBounds);
    updateBounds();
    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("resize", updateBounds);
      unsubscribe();
      void window.electron.browserClose();
    };
  }, [listingUrl, startInstall, listing, downloadPlatform, preferLatest, manualOnly, downloadLanguage]);

  const go = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setMessage("");
    void window.electron.browserNavigate(address).catch((error) => setMessage(String(error)));
  };

  return (
    <div className="embedded-browser">
      <div className="embedded-browser__toolbar">
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" title="Back" disabled={!state.canGoBack || busy} onClick={() => void window.electron.browserGoBack()}>←</button>
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" title="Forward" disabled={!state.canGoForward || busy} onClick={() => void window.electron.browserGoForward()}>→</button>
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" title="Reload" disabled={busy} onClick={() => void window.electron.browserReload()}>↻</button>
        <form className="embedded-browser__address-form" onSubmit={go}>
          <input aria-label="Website address" disabled={busy} value={address} onChange={(event) => setAddress(event.target.value)} spellCheck={false} placeholder="Enter a URL" />
          <button className="hydra-custom-button" type="submit" disabled={busy}>Go</button>
        </form>
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" title="Close browser" disabled={busy} onClick={() => navigate(returnTo, startInstall && listing ? {state:{reopenListing:listing.url}} : undefined)}>Close</button>
      </div>
      {returnTo === "/itch-catalogue" && <div className="embedded-browser__download-actions">
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={state.loading || state.downloadActive || readingListing || busy} onClick={()=>void useListing()}>Use listing in Hydra</button>
        {typeof installedObjectId === "string" && <button className="hydra-custom-button" type="button" disabled={state.loading || state.downloadActive || readingListing || busy} onClick={()=>void refreshScreenshots()}>{readingListing ? "Reading listing…" : "Refresh game screenshots"}</button>}
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={state.loading || state.downloadActive || enabling || busy} onClick={()=>void enableDownload(false)}>{state.downloadArmed && !state.downloadAutoInstallArmed ? "Renew download permission" : "Enable game download"}</button>
        <button className="hydra-custom-button" type="button" disabled={state.loading || state.downloadActive || enabling || busy} onClick={()=>void enableDownload(true)}>{state.downloadAutoInstallArmed ? "Renew download & install" : "Enable download & install"}</button>
        {state.downloadedZipReady && <button className="hydra-custom-button" type="button" disabled={busy || state.downloadActive} onClick={()=>void installZip()}>{busy ? "Installing archive…" : "Install downloaded archive"}</button>}
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" onClick={()=>navigate("/downloads")}>View downloads</button>
        {(state.downloadArmed || state.downloadActive) && <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={busy} onClick={()=>void window.electron.cancelItchBrowserDownload()}>Cancel download</button>}
      </div>}
      {startingInstall && <div className="embedded-browser__status" role="status">Opening the official listing and preparing automatic installation…</div>}
      {startInstall && state.downloadAutoInstallArmed && <div className="embedded-browser__status" role="status">Complete any required file selection, payment, donation or claim on the official page.</div>}
      {state.downloadMessage && <div className="embedded-browser__status" role="status">{state.downloadMessage}</div>}
      {busy && message && <div className="embedded-browser__status" role="status">{message}</div>}
      {(!busy && message || state.error) && <div className="embedded-browser__error" role="alert">{(!busy && message) || state.error}</div>}
      <div className="embedded-browser__viewport" ref={viewport} aria-label={state.title || "Embedded web page"} />
    </div>
  );
}
