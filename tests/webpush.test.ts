import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { b64urlDecode, b64urlEncode, encryptPayload, generateVapidKeys, vapidAuthHeader } from "../src/engine/webpush";

const ece = createRequire(import.meta.url)("http_ece");

describe("Web Push (RFC 8291 / 8292)", () => {
  it("un message chiffré est déchiffrable par une implémentation indépendante (http_ece)", async () => {
    // Clés d'un « navigateur » fictif
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const uaPub = new Uint8Array((await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer);
    const uaJwk = await crypto.subtle.exportKey("jwk", ua.privateKey);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const msg = JSON.stringify({ title: "Test", body: "Maison à Romagnat — 82/100" });
    const body = await encryptPayload(new TextEncoder().encode(msg), b64urlEncode(uaPub), b64urlEncode(auth));

    const { createECDH } = await import("node:crypto");
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(b64urlDecode(uaJwk.d!)));
    const out = ece.decrypt(Buffer.from(body), { version: "aes128gcm", privateKey: ecdh, dh: undefined, authSecret: Buffer.from(auth) });
    expect(out.toString("utf8")).toBe(msg);
  });

  it("l'en-tête VAPID est un JWT ES256 valide", async () => {
    const keys = await generateVapidKeys();
    const h: string = await vapidAuthHeader("https://fcm.googleapis.com/fcm/send/abc", keys, "mailto:test@example.invalid");
    const m = h.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(m).not.toBeNull();
    const [hd, pl, sig] = m![1].split(".");
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(pl)));
    expect(payload.aud).toBe("https://fcm.googleapis.com");
    const pub = await crypto.subtle.importKey("raw", b64urlDecode(m![2]), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, b64urlDecode(sig), new TextEncoder().encode(`${hd}.${pl}`));
    expect(ok).toBe(true);
  });
});
