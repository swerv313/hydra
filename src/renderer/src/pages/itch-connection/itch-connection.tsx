import { useState } from "react";

export function ItchConnection() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);

  async function check() {
    setBusy(true);
    setMessage("");
    setOk(false);
    try {
      const result = await window.electron.checkItchButlerConnection();
      setOk(result.ok);
      setMessage(result.message);
    } catch {
      setMessage("Connection check failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16, maxWidth: 720 }}>
      <h1>itch.io connection</h1>
      <p>Experimental connection diagnostic for the official itch.io Butler service.</p>
      <p>Download Butler from itch.io's official distribution, extract it, and select its executable below. Only select a binary you trust.</p>
      <button type="button" disabled={busy} onClick={check}
        style={{ alignSelf: "flex-start", background: "#6945b8", color: "#fff", border: "1px solid #9274db", borderRadius: 8, padding: "12px 20px", cursor: busy ? "wait" : "pointer" }}>
        {busy ? "Checking connection…" : "Select Butler and test connection"}
      </button>
      {message && <p role="status" style={{ color: ok ? "#86d8a0" : "#ffb6b6" }}>{message}</p>}
      <p>Account login, library access, installation and launching are not implemented in this diagnostic.</p>
    </div>
  );
}
