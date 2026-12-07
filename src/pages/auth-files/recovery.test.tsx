import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import i18n from "@/i18n";
import type { AuthFile } from "@/lib/types";
import { builtInProvider } from "../oauth";
import { StatusCell } from "./dialogs";
import { RenewalDetails } from "./recovery";

test("renders a sign-in warning for a still-active credential", async () => {
  await i18n.changeLanguage("en");
  const target: AuthFile = {
    id: "a",
    name: "a.json",
    status: "active",
    requires_sign_in: true,
    renewal_state: "sign_in_required",
    recovery_stage: "sign_in_required",
    refresh_error: { code: "invalid_grant", message: "Refresh grant expired", http_status: 401 },
  };
  expect(renderToStaticMarkup(<StatusCell file={target} />)).toContain("Sign-in required");
  const details = renderToStaticMarkup(<RenewalDetails target={target} />);
  expect(details).toContain("Sign-in required (token not yet expired)");
  expect(details).toContain("invalid_grant / 401 / Refresh grant expired");
  expect(details).toContain("this CPA instance");
});

test("does not conflate successful inference with verified renewal", async () => {
  await i18n.changeLanguage("en");
  const details = renderToStaticMarkup(
    <RenewalDetails
      target={{
        id: "a",
        name: "a.json",
        renewal_state: "awaiting_first_renewal",
        recovery_stage: "inference_verified",
        inference_verified: true,
        renewal_verified: false,
      }}
    />,
  );
  expect(details).toContain("Inference verified");
  expect(details).toContain("Awaiting first automatic renewal");
  expect(details).not.toContain("Automatic renewal verified");
  expect(renderToStaticMarkup(<RenewalDetails target={{ id: "b", name: "b.json" }} />)).toBe("");
});

test("resolves GitHub Copilot as a built-in OAuth provider for targeted recovery", () => {
  expect(builtInProvider("copilot")).toMatchObject({
    id: "copilot",
    name: "GitHub Copilot",
    hintKey: "oauth.hints.copilot",
  });
});

test("renders account_on_hold status badge for disabled Claude credentials", async () => {
  await i18n.changeLanguage("en");
  const html = renderToStaticMarkup(
    <StatusCell
      file={{
        id: "claude-hold",
        name: "claude-hold.json",
        provider: "claude",
        disabled: true,
        status: "disabled",
        status_message: "account_on_hold",
        refresh_error: { code: "account_on_hold", message: "account_on_hold", http_status: 400 },
      }}
    />,
  );
  expect(html).toContain("Account on hold");
  expect(html).toContain("Disabled");
});
