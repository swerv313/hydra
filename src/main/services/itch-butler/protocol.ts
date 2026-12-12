/** Minimal, bounded handshake parser for itch.io's documented local Butler daemon. */
export function parseButlerListener(line: string): { port: number; secret: string } | null {
  const message = JSON.parse(line);
  if (message?.type !== "butlerd/listen-notification") return null;
  const address = message.tcp?.address;
  const secret = message.secret;
  const match = typeof address === "string" ? /^127\.0\.0\.1:(\d{1,5})$/.exec(address) : null;
  const port = match ? Number(match[1]) : 0;
  if (!port || port > 65535 || typeof secret !== "string" || !secret || secret.length > 4096) {
    throw new Error("Invalid Butler listener");
  }
  return { port, secret };
}

export function authenticationAccepted(line: string): boolean {
  const message = JSON.parse(line);
  return message?.id === 1 && message.result?.ok === true && !message.error;
}
