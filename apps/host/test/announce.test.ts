/*
 * What the host says of itself once it listens (`announce.ts`): where a browser opens it, and with
 * a token, one link per address it can be opened at.
 */
import type { networkInterfaces } from "node:os";
import { describe, expect, it } from "vitest";
import { lanAddresses, startupLines } from "../src/announce";

const started = {
  version: "0.1.0",
  url: "http://127.0.0.1:8788",
  port: 8788,
  dataDir: "/home/me/.setsuna",
  everywhere: false,
  webClient: true,
};

/** The networks a machine is on, as `os.networkInterfaces()` reports them. */
const found: ReturnType<typeof networkInterfaces> = {
  lo: [
    {
      address: "127.0.0.1",
      netmask: "255.0.0.0",
      family: "IPv4",
      mac: "00:00:00:00:00:00",
      internal: true,
      cidr: "127.0.0.1/8",
    },
  ],
  eth0: [
    {
      address: "192.168.1.20",
      netmask: "255.255.255.0",
      family: "IPv4",
      mac: "aa:bb:cc:dd:ee:f1",
      internal: false,
      cidr: "192.168.1.20/24",
    },
    {
      address: "fe80::1",
      netmask: "ffff:ffff:ffff:ffff::",
      family: "IPv6",
      mac: "aa:bb:cc:dd:ee:f1",
      internal: false,
      cidr: "fe80::1/64",
      scopeid: 2,
    },
  ],
  docker0: [
    {
      address: "172.17.0.1",
      netmask: "255.255.0.0",
      family: "IPv4",
      mac: "02:42:ac:11:00:01",
      internal: false,
      cidr: "172.17.0.1/16",
    },
  ],
};

describe("what the host says of itself", () => {
  it("names the addresses other machines reach it on: the IPv4 ones, loopback left out", () => {
    expect(lanAddresses(found)).toEqual([
      { name: "eth0", address: "192.168.1.20" },
      { name: "docker0", address: "172.17.0.1" },
    ]);
    // A machine with nothing but loopback, and a report with nothing in it.
    expect(lanAddresses({ lo: found.lo })).toEqual([]);
    expect(lanAddresses({})).toEqual([]);
  });

  it("says where it is, and nothing of a token when a browser needs none", () => {
    expect(startupLines(started)).toEqual([
      "Setsuna 0.1.0 is on http://127.0.0.1:8788   (data: /home/me/.setsuna)",
    ]);
  });

  it("says when there is no web client to open", () => {
    expect(startupLines({ ...started, webClient: false })).toEqual([
      "Setsuna 0.1.0 is on http://127.0.0.1:8788   (data: /home/me/.setsuna)",
      "No web client is built here: open the dev client (`pnpm dev:client`), or build one (`pnpm build:web`).",
    ]);
  });

  it("gives the link that lets a browser in, when it needs a token", () => {
    expect(
      startupLines(
        {
          ...started,
          token: "t0ken",
          tokenFile: "/home/me/.setsuna/access-token",
        },
        [{ name: "eth0", address: "192.168.1.20" }],
      ),
    ).toEqual([
      "Setsuna 0.1.0 is on http://127.0.0.1:8788   (data: /home/me/.setsuna)",
      "This address needs a token. Open it once in the browser to be let in:",
      "  http://127.0.0.1:8788/?token=t0ken",
      "(it is kept in /home/me/.setsuna/access-token)",
    ]);
  });

  it("gives one link per network it is on, when it listens on every interface", () => {
    const lines = startupLines(
      {
        ...started,
        everywhere: true,
        token: "t0ken",
        tokenFile: "/home/me/.setsuna/access-token",
      },
      lanAddresses(found),
    );
    expect(lines).toEqual([
      "Setsuna 0.1.0 is on http://127.0.0.1:8788 and on every interface   (data: /home/me/.setsuna)",
      "This address needs a token. Open it once in the browser to be let in:",
      "  http://127.0.0.1:8788/?token=t0ken",
      "  http://192.168.1.20:8788/?token=t0ken   (eth0)",
      "  http://172.17.0.1:8788/?token=t0ken   (docker0)",
      "(the first is for this machine, the others for the networks it is on; the token is kept in /home/me/.setsuna/access-token)",
    ]);
    // On a machine with no other network, the one link is still given.
    expect(
      startupLines(
        { ...started, everywhere: true, token: "t0ken", tokenFile: "t" },
        [],
      ),
    ).toHaveLength(4);
  });
});
