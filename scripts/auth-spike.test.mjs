import { it, expect, vi } from "vitest";
import { verify, createPublicKey, createHash } from "node:crypto";
import { session, authorize, exchange, inspect } from "./auth-spike.mjs";

it("accepts only a state-matched loopback code and binds PKCE", async () => {
  const flow = session();
  const result = await authorize(flow, AbortSignal.timeout(3000), async (href) => {
    const q = new URL(href).searchParams;
    expect(q.get("scope")).toContain("offline_access");
    expect(q.get("code_challenge_method")).toBe("S256");
    expect(q.get("code_challenge")).toBe(
      createHash("sha256").update(flow.verifier).digest("base64url"),
    );
    const redirect = q.get("redirect_uri");
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect((await fetch(redirect + "?code=bad&state=wrong")).status).toBe(400);
    await fetch(redirect + "?code=demo&state=" + q.get("state"));
  });
  expect(result.code).toBe("demo");
});
it("stops listening on cancel", async () => {
  const controller = new AbortController();
  let redirect;
  await expect(
    authorize(session(), controller.signal, async (href) => {
      redirect = new URL(href).searchParams.get("redirect_uri");
      controller.abort();
    }),
  ).rejects.toThrow();
  await expect(fetch(redirect)).rejects.toThrow();
});
it("signs a fresh proof for nonce retry and refresh and prints only selected claims", async () => {
  const flow = session();
  const claims = {
    email: "test@example.invalid",
    email_verified: true,
    azp: "workdonex-dev",
    aud: "time-api-dev",
    cnf: { jkt: flow.thumbprint },
    unrelated: "not for output",
  };
  const token = "test." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".test";
  const print = vi.fn();
  const ids = new Set();
  const decode = (v) => JSON.parse(Buffer.from(v, "base64url"));
  const request = async (url, { headers, body }) => {
    const [h, p, s] = headers.DPoP.split(".");
    const { jwk } = decode(h);
    expect(jwk.d).toBeUndefined();
    expect(
      verify(
        "sha256",
        Buffer.from(h + "." + p),
        { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
        Buffer.from(s, "base64url"),
      ),
    ).toBe(true);
    const payload = decode(p);
    expect(payload.htu).toBe(url);
    expect(payload.htm).toBe("POST");
    ids.add(payload.jti);
    if (ids.size === 1)
      return Response.json(
        { error: "use_dpop_nonce" },
        { status: 400, headers: { "DPoP-Nonce": "retry" } },
      );
    expect(payload.nonce).toBe("retry");
    if (ids.size === 2) expect(body.get("code_verifier")).toBe(flow.verifier);
    else expect(body.get("refresh_token")).toBe("test-refresh");
    return Response.json({ access_token: token, refresh_token: "test-refresh" });
  };
  await exchange(
    flow,
    { code: "demo", redirect_uri: "http://127.0.0.1:1234/callback" },
    AbortSignal.timeout(2000),
    request,
    print,
  );
  expect(ids.size).toBe(3);
  expect(print).toHaveBeenCalledTimes(2);
  const output = JSON.stringify(print.mock.calls);
  for (const secret of [token, "not for output", "test-refresh", flow.verifier])
    expect(output).not.toContain(secret);
  expect(inspect(token, "wrong").valid).toBe(false);
});
it("rejects a declined login without exposing the server description", async () => {
  const flow = session();
  await expect(
    authorize(flow, AbortSignal.timeout(3000), async (href) => {
      const q = new URL(href).searchParams;
      await fetch(
        q.get("redirect_uri") +
          "?error=access_denied&error_description=private&state=" +
          flow.state,
      );
    }),
  ).rejects.toMatchObject({ message: "" });
});
