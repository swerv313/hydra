import { createHash } from "node:crypto";

export const BUTLER_PACKAGE = {
  version: "15.32.0",
  url: "https://github.com/itchio/butler/releases/download/v15.32.0/butler-windows-amd64.zip",
  sha256: "3b5b0ecbdc881fb5394a9094bce13dfcfc602e9c586224b44adc9f859eaf1222",
  maximumBytes: 64 * 1024 * 1024,
} as const;

export function verifyArchive(bytes: Uint8Array, expected: string): boolean {
  return /^[0-9a-f]{64}$/.test(expected) &&
    bytes.byteLength > 0 && bytes.byteLength <= BUTLER_PACKAGE.maximumBytes &&
    createHash("sha256").update(bytes).digest("hex") === expected;
}
