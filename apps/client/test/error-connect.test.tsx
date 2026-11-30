import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/error-connect.tsx";

test("an action refused because its machine is not connected is answered by the banner's way to connect it", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });
  await app.press("label:Try");
  await app.waitFor("text:lab isn't connected. Try again once it is.");
  await app.press("id:host-error-banner >> label:Connect");
  const calls = () => app.texts().flatMap((text) => (text ?? "").split("\n"));
  await app.waitUntil(() =>
    calls().includes('sshHosts.connect {"hostId":"s-lab"}'),
  );
  expect(calls().includes('sshHosts.connect {"hostId":"s-lab"}')).toBe(true);
  // Connecting it answers the failure: the banner is put away.
  expect(app.shows("id:host-error-banner")).toBe(false);
});
