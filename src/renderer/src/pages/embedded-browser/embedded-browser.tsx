import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useLibrary } from "@renderer/hooks";
import { buildGameDetailsPath } from "@renderer/helpers";
import "./embedded-browser.scss";
import "../../components/hydra-custom-buttons.css";

type BrowserState = {
  url: string; title: string; loading: boolean;
  canGoBack: boolean; canGoForward: boolean; error?: string;
  downloadArmed?: boolean; downloadActive?: boolean; downloadMessage?: string; downloadedZipReady?: boolean;
  downloadAutoInstallArmed?: boolean; downloadAutoInstallActive?: boolean; autoInstallZipId?: string; preparingItchZip?: boolean;
};

export function EmbeddedBrowser() {
  const navigate = useNavigate();
  const { updateLibrary } = useLibrary();
  const location = useLocation();
  const listingUrl = (location.state as { url?: unknown } | null)?.url;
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
  const attemptedAutoInstall = useRef<string | undefined>(undefined);
  const mounted = useRef(false);
  const [enabling, setEnabling] = useState(false);
  const busy = installing || Boolean(state.preparingItchZip);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const installZip = useCallback(async (autoId?: string) => {
    if (installLock.current) return;
    installLock.current = true; setInstalling(true); setMessage("Preparing ZIP installation…");
    try {
      const result = await window.electron.prepareDownloadedItchZip(autoId);
      if (!result.ok) { if (mounted.current) setMessage(result.message); return; }
      if (mounted.current) setMessage("Registering extracted game in Hydra…");
      const game = await window.electron.addCustomGameToLibrary(result.title, result.executablePath, "", "", "");
      await updateLibrary();
      if (mounted.current) navigate(buildGameDetailsPath({shop:"custom",objectId:game.objectId,title:game.title}));
    } catch { if (mounted.current) setMessage("Could not register the game. Extracted files are preserved; use Add custom game to select the executable."); }
    finally { installLock.current = false; if (mounted.current) setInstalling(false); }
  }, [navigate, updateLibrary]);
  useEffect(() => {
    const id = state.autoInstallZipId;
    if (returnTo !== "/itch-catalogue" || !id || attemptedAutoInstall.current === id || !state.downloadedZipReady || state.downloadActive || state.preparingItchZip || installLock.current) return;
    attemptedAutoInstall.current = id;
    void installZip(id);
  }, [state.autoInstallZipId, state.downloadedZipReady, state.downloadActive, state.preparingItchZip, returnTo, installZip]);
  async function enableDownload(autoInstall: boolean) {
    if (enabling || installLock.current) return;
    setEnabling(true); setMessage("");
    try { const result = await window.electron.enableItchBrowserDownload(autoInstall); if (!result.ok) setMessage(result.message); }
    catch { setMessage("Unable to enable download."); }
    finally { if (mounted.current) setEnabling(false); }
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
        void window.electron.browserOpen(requestedUrl).catch((error) => setMessage(String(error)));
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
  }, [listingUrl]);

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
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" title="Close browser" disabled={state.downloadActive || busy} onClick={() => navigate(returnTo)}>Close</button>
      </div>
      {returnTo === "/itch-catalogue" && <div className="embedded-browser__download-actions">
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={state.loading || state.downloadActive || readingListing || busy} onClick={()=>void useListing()}>Use listing in Hydra</button>
        <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={state.loading || state.downloadActive || enabling || busy} onClick={()=>void enableDownload(false)}>{state.downloadArmed && !state.downloadAutoInstallArmed ? "Renew download permission" : "Enable game download"}</button>
        <button className="hydra-custom-button" type="button" disabled={state.loading || state.downloadActive || enabling || busy} onClick={()=>void enableDownload(true)}>{state.downloadAutoInstallArmed ? "Renew download & install" : "Enable download & install"}</button>
        {state.downloadedZipReady && <button className="hydra-custom-button" type="button" disabled={busy || state.downloadActive} onClick={()=>void installZip()}>{busy ? "Installing ZIP…" : "Install downloaded ZIP"}</button>}
        {(state.downloadArmed || state.downloadActive) && <button className="hydra-custom-button hydra-custom-button--secondary" type="button" disabled={busy} onClick={()=>void window.electron.cancelItchBrowserDownload()}>Cancel download</button>}
      </div>}
      {state.downloadMessage && <div className="embedded-browser__status" role="status">{state.downloadMessage}</div>}
      {busy && message && <div className="embedded-browser__status" role="status">{message}</div>}
      {(!busy && message || state.error) && <div className="embedded-browser__error" role="alert">{(!busy && message) || state.error}</div>}
      <div className="embedded-browser__viewport" ref={viewport} aria-label={state.title || "Embedded web page"} />
    </div>
  );
}
