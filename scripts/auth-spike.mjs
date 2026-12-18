// Throwaway M0 smoke test only. No credentials leave memory or go to the renderer.
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";

const issuer = "https://login.codeunity.de/realms/codeunity";
const client = "workdonex-dev";
const endpoint = issuer + "/protocol/openid-connect/token";
const audience = "time-api-dev";
const encode = (x) => Buffer.from(x).toString("base64url");
const digest = (x) => createHash("sha256").update(x).digest("base64url");
const random = () => randomBytes(32).toString("base64url");

export function session() {
  const verifier = random();
  const state = random();
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { crv, kty, x, y } = publicKey.export({ format: "jwk" });
  const jwk = { crv, kty, x, y };
  const thumbprint = digest(JSON.stringify(jwk));
  function proof(nonce) {
    const header = encode(JSON.stringify({ typ: "dpop+jwt", alg: "ES256", jwk }));
    const payload = encode(
      JSON.stringify({
        jti: randomUUID(),
        htm: "POST",
        htu: endpoint,
        iat: Math.floor(Date.now() / 1000),
        nonce,
      }),
    );
    const data = header + "." + payload;
    return (
      data +
      "." +
      sign("sha256", Buffer.from(data), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString(
        "base64url",
      )
    );
  }
  function authorization(redirect) {
    const url = new URL(issuer + "/protocol/openid-connect/auth");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: client,
      scope: "openid email offline_access",
      redirect_uri: redirect,
      state,
      code_challenge: digest(verifier),
      code_challenge_method: "S256",
      dpop_jkt: thumbprint,
    });
    return url.href;
  }
  return { state, verifier, thumbprint, proof, authorization };
}

async function browser(url) {
  const win = process.platform === "win32";
  const child = spawn(
    win ? "rundll32.exe" : "open",
    win ? ["url.dll,FileProtocolHandler", url] : [url],
    { stdio: "ignore", windowsHide: true },
  );
  const [code] = await once(child, "exit");
  if (code !== 0) throw Error();
}
export async function authorize(flow, signal, open = browser) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening", { signal });
    const redirect = "http://127.0.0.1:" + server.address().port + "/callback";
    return await new Promise((resolve, reject) => {
      const abort = () => reject(Error());
      signal.throwIfAborted();
      signal.addEventListener("abort", abort, { once: true });
      server.on("request", (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        const fail = () => {
          res.writeHead(400);
          res.end("Invalid request.");
        };
        let url;
        try {
          url = new URL(req.url, redirect);
        } catch {
          return fail();
        }
        const q = url.searchParams;
        if (
          req.method !== "GET" ||
          req.headers.host !== url.host ||
          url.origin !== new URL(redirect).origin ||
          url.pathname !== "/callback" ||
          q.get("state") !== flow.state ||
          (q.has("iss") && q.get("iss") !== issuer)
        )
          return fail();
        const code = q.get("code");
        if (!code || q.has("error")) {
          res.end("Sign-in cancelled.");
          reject(Error());
          return;
        }
        res.end("Return to the workdoneX terminal. You can close this tab.");
        resolve({ code, redirect_uri: redirect });
      });
      open(flow.authorization(redirect)).catch(reject);
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export function inspect(token, thumbprint) {
  // Decode for human inspection only. Never use these unverified claims for authorization.
  const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
  const { aud, azp, email, email_verified, cnf } = claims;
  const audiences = Array.isArray(aud) ? aud : [aud];
  const valid =
    audiences.length === 1 &&
    audiences[0] === audience &&
    azp === client &&
    typeof email === "string" &&
    !!email &&
    email_verified === true &&
    cnf?.jkt === thumbprint &&
    !Object.hasOwn(claims, "permissions") &&
    !Object.hasOwn(claims, "client_id");
  return { aud, azp, email, email_verified, cnf: { jkt: cnf?.jkt }, valid };
}

export async function exchange(flow, authorization, signal, request = fetch, print = console.log) {
  let nonce;
  async function post(data) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await request(endpoint, {
        method: "POST",
        redirect: "error",
        signal,
        headers: { DPoP: flow.proof(nonce) },
        body: new URLSearchParams({ client_id: client, ...data }),
      });
      nonce = response.headers.get("DPoP-Nonce") ?? nonce;
      const tokens = await response.json();
      if (!response.ok && tokens.error === "use_dpop_nonce" && nonce) continue;
      if (!response.ok || !tokens.access_token) throw Error();
      const result = inspect(tokens.access_token, flow.thumbprint);
      print(data.grant_type, result);
      if (!result.valid) throw Error();
      return tokens;
    }
    throw Error();
  }
  const first = await post({
    grant_type: "authorization_code",
    code_verifier: flow.verifier,
    ...authorization,
  });
  if (!first.refresh_token) throw Error();
  await post({ grant_type: "refresh_token", refresh_token: first.refresh_token });
}

if (import.meta.main) {
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
  try {
    console.log(
      "Complete sign-in in the system browser. Ctrl+C cancels. Only selected claims will be shown.",
    );
    const flow = session();
    await exchange(flow, await authorize(flow, signal), signal);
    console.log("Initial and refreshed claims passed.");
  } catch {
    console.error(
      signal.aborted ? "Cancelled or timed out." : "Sign-in, claim check or refresh failed.",
    );
    process.exitCode = 1;
  }
}
