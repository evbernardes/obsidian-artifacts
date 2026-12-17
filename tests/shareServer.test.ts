import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { route, ShareServer, type ShareSource } from "../src/core/shareServer";

const source: ShareSource = {
  list: () => [{ id: "x y/x y", name: "<b>x y</b>", version: 2, updated: "2026-12-16T10:00:00.000Z" }],
  read: async () => "<p>page</p>",
};

describe("share route", () => {
  it("reads the paths under the token", () => {
    expect(route("/tok/", "tok")).toEqual({ kind: "index" });
    expect(route("/tok/a/x%20y", "tok")).toEqual({ kind: "view", id: "x y" });
    expect(route("/tok/a/x%20y/page", "tok")).toEqual({ kind: "page", id: "x y" });
    expect(route("/tok/a/x%2Fy/download", "tok")).toEqual({ kind: "download", id: "x/y" });
  });

  it("refuses the rest", () => {
    expect(route("/bad/", "tok")).toBeNull();
    expect(route("/tok", "tok")).toBeNull();
    expect(route("/tok/a/x/page/more", "tok")).toBeNull();
    expect(route("/tok/a/x/other", "tok")).toBeNull();
    expect(route("/tok/a/%", "tok")).toBeNull();
    expect(route("//", "")).toBeNull();
  });
});

describe("share server", () => {
  const server = new ShareServer(source);
  let base = "";
  let port = 0;
  const id = encodeURIComponent("x y/x y");

  beforeAll(async () => {
    await server.start(0, "tok");
    port = server.port;
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(() => server.stop());

  it("lists the shared ones with escaped names", async () => {
    const text = await (await fetch(`${base}/tok/`)).text();
    expect(text).toContain(`href="a/${id}"`);
    expect(text).not.toContain("<b>");
    expect(text).toContain("&#60;b&#62;x y");
  });

  it("serves the viewer, the page and the download", async () => {
    expect(await (await fetch(`${base}/tok/a/${id}`)).text()).toContain(`src="${id}/page"`);
    const page = await fetch(`${base}/tok/a/${id}/page`);
    expect(await page.text()).toBe("<p>page</p>");
    expect(page.headers.get("content-disposition")).toBeNull();
    const download = await fetch(`${base}/tok/a/${id}/download`);
    expect(download.headers.get("content-disposition")).toBe("attachment; filename*=UTF-8''%3Cb%3Ex%20y%3C%2Fb%3E.html");
  });

  it("answers nothing else", async () => {
    expect((await fetch(`${base}/bad/`)).status).toBe(404);
    expect((await fetch(`${base}/tok/a/nope/page`)).status).toBe(404);
    expect((await fetch(`${base}/tok/`, { method: "POST" })).status).toBe(405);
  });

  it("frees the port when stopped", async () => {
    await server.stop();
    expect(server.running).toBe(false);
    const next = new ShareServer(source);
    await next.start(port, "tok");
    await next.stop();
  });
});
