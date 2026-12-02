import express from "express";
import { describe, expect, it } from "vitest";
import {
  bearerToken,
  corsPolicy,
  DEV_ORIGINS,
  listenHost,
  originAllowed,
  PAGES_ORIGIN,
  tokenMatches,
  TRUST_PROXY,
} from "./security.ts";

describe("listenHost", () => {
  it("is IPv4 loopback unless HOST says otherwise", () => {
    expect(listenHost({})).toBe("127.0.0.1");
    expect(listenHost({ HOST: "  " })).toBe("127.0.0.1");
    expect(listenHost({ HOST: "0.0.0.0" })).toBe("0.0.0.0");
  });
});

describe("corsPolicy / originAllowed", () => {
  it("uses ALLOWED_ORIGINS exactly when set (the live service), and refuses everything else", () => {
    const policy = corsPolicy({ ALLOWED_ORIGINS: "https://vekbui96.github.io/" });
    expect(policy).toEqual({ reflectAny: false, allowed: [PAGES_ORIGIN] });
    expect(originAllowed(PAGES_ORIGIN, policy)).toBe(true);
    expect(originAllowed("https://evil.example", policy)).toBe(false);
    expect(originAllowed("http://localhost:5173", policy)).toBe(false);
    expect(originAllowed("null", policy)).toBe(false);
    // A prefix or a lookalike is not the origin.
    expect(originAllowed("https://vekbui96.github.io.evil.example", policy)).toBe(false);
  });

  it("allows Pages plus the localhost dev origins when ALLOWED_ORIGINS is unset", () => {
    const policy = corsPolicy({});
    expect(policy.reflectAny).toBe(false);
    expect(policy.allowed).toEqual([PAGES_ORIGIN, ...DEV_ORIGINS]);
    expect(originAllowed("http://localhost:5173", policy)).toBe(true);
    expect(originAllowed("http://localhost:9999", policy)).toBe(false);
  });

  it("no longer reflects any Origin by default; CORS_STRICT=false or * opt back in", () => {
    expect(corsPolicy({ CORS_STRICT: "true" }).reflectAny).toBe(false);
    expect(corsPolicy({ CORS_STRICT: "false" }).reflectAny).toBe(true);
    const star = corsPolicy({ ALLOWED_ORIGINS: "*" });
    expect(star.reflectAny).toBe(true);
    expect(originAllowed("https://anything.example", star)).toBe(true);
  });

  it("has nothing to decide for a request without an Origin", () => {
    expect(originAllowed(undefined, corsPolicy({ ALLOWED_ORIGINS: PAGES_ORIGIN }))).toBe(true);
  });
});

describe("TRUST_PROXY", () => {
  it("believes X-Forwarded-For from loopback (Funnel) and from nobody else", () => {
    const app = express();
    app.set("trust proxy", TRUST_PROXY);
    const trust = app.get("trust proxy fn") as (addr: string, i: number) => boolean;
    expect(trust("127.0.0.1", 0)).toBe(true);
    expect(trust("::1", 0)).toBe(true);
    expect(trust("100.64.0.7", 0)).toBe(false); // a tailnet peer
    expect(trust("192.168.86.54", 0)).toBe(false); // the LAN
    expect(trust("203.0.113.9", 0)).toBe(false);
  });
});

describe("tokenMatches / bearerToken", () => {
  it("matches only the exact token, and never an empty one", () => {
    expect(tokenMatches("s3cret-token", "s3cret-token")).toBe(true);
    expect(tokenMatches("s3cret-tokeN", "s3cret-token")).toBe(false);
    expect(tokenMatches("s3cret", "s3cret-token")).toBe(false);
    expect(tokenMatches("s3cret-token-and-more", "s3cret-token")).toBe(false);
    expect(tokenMatches("", "s3cret-token")).toBe(false);
    expect(tokenMatches("", "")).toBe(false);
    expect(tokenMatches("anything", "")).toBe(false);
  });

  it("reads a Bearer header", () => {
    expect(bearerToken("Bearer abc")).toBe("abc");
    expect(bearerToken("bearer abc")).toBe("");
    expect(bearerToken("Basic abc")).toBe("");
    expect(bearerToken(undefined)).toBe("");
  });
});
