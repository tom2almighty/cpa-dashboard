import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, ExternalLink, LogIn, X } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { useCopiedState } from "@/hooks/use-copied-state";
import { useI18n } from "@/i18n/context";
import { api, configQuery, errorText } from "@/lib/api";
import { CREDENTIALS_KEY, credentialTarget } from "@/lib/credentials";
import { fetchPlugins, PLUGINS_KEY, pluginOAuthProviders } from "@/lib/plugins";
import type { AuthFile } from "@/lib/types";
import { PluginLogo } from "./plugins/shared";

type Provider = { id: string; name: string; hintKey: string; logo?: string; plugin?: boolean };

// 与官方面板一致：只有浏览器回调流程需要后端在 CPA 主机上监听回调端口。
const WEBUI_SUPPORTED = new Set(["codex", "claude", "antigravity", "xai", "devin", "google-ultra"]);

// 这些提供方支持登录会话代理；其余内置与插件提供方都按会话代理处理
const PROXY_SUPPORTED = new Set([
  "codex",
  "claude",
  "antigravity",
  "google-ultra",
  "xai",
  "devin",
  "copilot",
  "kimi",
  "kimi-ai",
  "meta",
]);

// 回调还是设备码流程由 auth-url 返回的 flow 决定
const PROVIDERS: Provider[] = [
  { id: "codex", name: "Codex", hintKey: "oauth.hints.codex" },
  { id: "claude", name: "Claude", hintKey: "oauth.hints.anthropic" },
  { id: "antigravity", name: "Antigravity", hintKey: "oauth.hints.antigravity" },
  { id: "google-ultra", name: "Google AI Ultra", hintKey: "oauth.hints.google_ultra" },
  { id: "xai", name: "xAI Grok", hintKey: "oauth.hints.xai" },
  { id: "devin", name: "Devin", hintKey: "oauth.hints.devin" },
  { id: "copilot", name: "GitHub Copilot", hintKey: "oauth.hints.copilot" },
  { id: "kimi", name: "Kimi", hintKey: "oauth.hints.kimi" },
  { id: "kimi-ai", name: "Kimi.ai", hintKey: "oauth.hints.kimi-ai" },
  { id: "meta", name: "Muse (Meta)", hintKey: "oauth.hints.meta" },
];

/**
 * 凭据 provider 对应的内置 OAuth 提供商。历史 Kimi 凭据可能写成 kimi.ai/kimi.com，
 * Google AI Ultra 别名可能写成 google_ultra/google-ai-ultra。
 */
export function builtInProvider(provider: string | undefined): Provider | undefined {
  const id = (provider ?? "").trim().toLowerCase();
  const normalized =
    id === "kimi.ai"
      ? "kimi-ai"
      : id === "kimi.com"
        ? "kimi"
        : id === "google_ultra" || id === "google-ai-ultra"
          ? "google-ultra"
          : id;
  return PROVIDERS.find((item) => item.id === normalized);
}

type Session = { url: string; state: string; flow?: string; user_code?: string; expires_in?: number };

export type OAuthStatusResponse = {
  status: "wait" | "ok" | "error";
  error?: string;
  auth_id?: string;
  saved?: boolean;
  adopted?: boolean;
  adoption_error?: string;
  verification_error?: string;
  recovery_stage?: string;
  renewal_state?: string;
  requires_sign_in?: boolean;
  inference_verified?: boolean;
  renewal_verified?: boolean;
  quota_blocked?: boolean;
};

export function oauthCompletionToast(
  data: OAuthStatusResponse,
  target: boolean,
): { level: "success" | "warning"; key: string; detail?: string } {
  if (data.adopted === false) {
    return { level: "warning", key: "oauth.saved_not_adopted", detail: data.adoption_error };
  }
  if (data.verification_error) {
    return { level: "warning", key: "oauth.verification_failed", detail: data.verification_error };
  }
  return { level: "success", key: target ? "auth_files.recovery_adopted" : "oauth.login_success" };
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const { t } = useI18n();
  const { copied, mark } = useCopiedState(1500);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        mark(text);
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? t("common.copied") : label}
    </Button>
  );
}

export function ProviderCard({
  provider,
  target,
  onComplete,
  configMissing,
}: {
  provider: Provider;
  target?: AuthFile;
  onComplete?: () => void;
  configMissing?: boolean;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [session, setSession] = useState<(Session & { deadline?: number }) | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [proxyUrl, setProxyUrl] = useState("");
  const [now, setNow] = useState(Date.now);
  const expired = session?.deadline !== undefined && now >= session.deadline;
  const supportsProxy = provider.plugin || PROXY_SUPPORTED.has(provider.id);

  const start = useMutation({
    mutationFn: () => {
      // 代理只能在请求体里传;is_webui 让 CPA 在本机监听回调端口,设备码与插件流程不需要
      const body: { provider: string; proxy_url?: string; is_webui?: boolean; name?: string; auth_index?: string } = {
        provider: provider.id,
        ...(target ? credentialTarget(target) : {}),
      };
      if (supportsProxy && proxyUrl.trim()) body.proxy_url = proxyUrl.trim();
      if (!provider.plugin && WEBUI_SUPPORTED.has(provider.id)) body.is_webui = true;
      return api<Session>("/v8/management/oauth/auth-url", { method: "POST", body });
    },
    onSuccess: (data) => {
      setNow(Date.now());
      setSession({ ...data, deadline: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined });
      setCallbackUrl("");
    },
  });

  // 设备码有效期倒计时,过期后停止轮询
  useEffect(() => {
    if (!session?.deadline || expired) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [session?.deadline, expired]);

  const status = useQuery({
    queryKey: ["oauth-status", session?.state],
    queryFn: () =>
      api<OAuthStatusResponse>(`/v8/management/oauth/status?state=${encodeURIComponent(session?.state ?? "")}`),
    enabled: Boolean(session?.state) && !expired,
    refetchInterval: (query) => (query.state.data?.status === "wait" || !query.state.data ? 2000 : false),
    refetchOnWindowFocus: false,
  });

  const done = status.data?.status === "ok";
  const failed = status.data?.status === "error";

  useEffect(() => {
    if (!done || !status.data) return;
    const outcome = oauthCompletionToast(status.data, Boolean(target));
    if (outcome.level === "warning") {
      const key =
        outcome.key === "oauth.saved_not_adopted" && outcome.detail ? "oauth.saved_not_adopted_detail" : outcome.key;
      toast.warning(
        t(key as never, {
          name: provider.name,
          ...(outcome.detail ? { message: outcome.detail } : {}),
        }),
      );
    } else {
      toast.success(t(outcome.key as never, { name: provider.name }));
    }
    queryClient.invalidateQueries({ queryKey: CREDENTIALS_KEY });
    setSession(null);
    onComplete?.();
  }, [done, status.data, provider.name, queryClient, t, target, onComplete]);

  const submit = useMutation({
    mutationFn: () =>
      api("/v8/management/oauth/callback", {
        method: "POST",
        body: { provider: provider.id, state: session?.state, redirect_url: callbackUrl.trim() },
      }),
    onSuccess: () => toast.success(t("oauth.callback_submitted")),
  });

  const cancel = useMutation({
    mutationFn: () =>
      api(`/v8/management/oauth/session?state=${encodeURIComponent(session?.state ?? "")}`, { method: "DELETE" }),
    onSettled: () => setSession(null),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (callbackUrl.trim()) submit.mutate();
  }

  const secondsLeft = session?.deadline ? Math.max(0, Math.ceil((session.deadline - now) / 1000)) : 0;

  return (
    <section aria-labelledby={`oauth-${provider.id}`} className="grid content-start gap-4 rounded-lg border p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {provider.logo && <PluginLogo src={provider.logo} name={provider.name} size="sm" />}
          <div className="min-w-0">
            <h2 id={`oauth-${provider.id}`} className="truncate font-medium">
              {provider.name}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{t(provider.hintKey as never)}</p>
          </div>
        </div>
        {session ? (
          <Button variant="ghost" size="sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
            <X />
            {t("oauth.cancel_login")}
          </Button>
        ) : (
          <Button size="sm" onClick={() => start.mutate()} disabled={start.isPending || configMissing}>
            {start.isPending ? <Spinner /> : <LogIn />}
            {t("oauth.login_btn")}
          </Button>
        )}
      </div>

      {!session && configMissing && (
        <p className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
          {t("oauth.google_ultra_config_required")}{" "}
          <Link to="/config" className="font-medium underline underline-offset-4 hover:opacity-80">
            {t("oauth.open_config")}
          </Link>
        </p>
      )}

      {!session && supportsProxy && (
        <div className="grid gap-1.5">
          <Label htmlFor={`proxy-${provider.id}`} className="text-xs text-muted-foreground">
            {t("oauth.proxy_label")}
          </Label>
          <Input
            id={`proxy-${provider.id}`}
            value={proxyUrl}
            onChange={(e) => {
              setProxyUrl(e.target.value);
              if (start.isError) start.reset();
            }}
            placeholder={t("oauth.proxy_placeholder")}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      )}
      {start.isError && <p className="text-xs text-destructive">{errorText(start.error)}</p>}

      {session && (
        <div className="grid gap-4 border-t pt-4">
          <div className="grid gap-2">
            <span className="text-sm text-muted-foreground">
              {session.user_code ? t("oauth.open_device_hint") : t("oauth.open_auth_hint")}
            </span>
            {session.user_code && (
              <div className="flex flex-wrap items-center gap-3">
                <code className="rounded-md bg-muted px-3 py-1.5 font-mono text-lg tracking-widest">
                  {session.user_code}
                </code>
                <CopyButton text={session.user_code} label={t("oauth.copy_code")} />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" nativeButton={false} render={<a href={session.url} target="_blank" rel="noreferrer" />}>
                <ExternalLink />
                {t("oauth.open_auth_page")}
              </Button>
              <CopyButton text={session.url} label={t("oauth.copy_url")} />
            </div>
          </div>

          {session.flow !== "device" && !done && (
            <form onSubmit={onSubmit} className="grid gap-2">
              <Label htmlFor={`callback-${provider.id}`}>{t("oauth.callback_label")}</Label>
              <div className="flex gap-2">
                <Input
                  id={`callback-${provider.id}`}
                  value={callbackUrl}
                  onChange={(e) => setCallbackUrl(e.target.value)}
                  placeholder="http://localhost:…/callback?code=…"
                />
                <Button type="submit" variant="outline" disabled={!callbackUrl.trim() || submit.isPending}>
                  {t("oauth.submit_callback")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t("oauth.callback_explain")}</p>
            </form>
          )}

          <p
            role="status"
            className={
              failed || expired ? "text-sm text-destructive" : "flex items-center gap-2 text-sm text-muted-foreground"
            }
          >
            {failed ? (
              `${t("oauth.login_failed")}${status.data?.error ?? t("oauth.unknown_error")}`
            ) : expired ? (
              t("oauth.code_expired")
            ) : (
              <>
                <Spinner />
                {t("oauth.waiting_auth")}
                {session.deadline !== undefined && (
                  <span className="tabular-nums">
                    {t("oauth.code_expires_in", {
                      time: `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`,
                    })}
                  </span>
                )}
              </>
            )}
          </p>
        </div>
      )}
    </section>
  );
}

export function OAuthPage() {
  const { t } = useI18n();
  const plugins = useQuery({
    queryKey: PLUGINS_KEY,
    queryFn: fetchPlugins,
    retry: false,
  });
  const googleUltraConfigured = useQuery({
    ...configQuery,
    select: (cfg) => {
      const oauth = cfg.oauth as { providers?: Record<string, Record<string, unknown>> } | undefined;
      const ultra = oauth?.providers?.["google-ultra"];
      return Boolean(
        typeof ultra?.["client-id"] === "string" &&
          ultra["client-id"].trim() &&
          typeof ultra?.["client-secret"] === "string" &&
          ultra["client-secret"].trim() &&
          typeof ultra?.["client-version"] === "string" &&
          ultra["client-version"].trim(),
      );
    },
  });
  const googleUltraMissing = googleUltraConfigured.isSuccess && !googleUltraConfigured.data;
  const builtIn = new Set(PROVIDERS.map((p) => p.id));
  const seen = new Set(builtIn);
  const pluginProviders: Provider[] = (plugins.data?.plugins ?? [])
    .filter((p) => p.supports_oauth)
    .flatMap((p) => {
      // 老版本只回 oauth_provider；都没有时沿用插件 id，保持旧行为
      const declared = pluginOAuthProviders(p);
      const providers = declared.length
        ? declared
        : [{ id: p.id, name: p.metadata?.name || p.id, logo: p.logo || p.metadata?.logo || "" }];
      const selected = providers.filter((item) => !seen.has(item.id));
      for (const item of selected) seen.add(item.id);
      // 没有逐入口名称时，多入口会共用插件名，用标识补足区分度
      const nameCounts = new Map<string, number>();
      for (const item of selected) nameCounts.set(item.name, (nameCounts.get(item.name) ?? 0) + 1);
      return selected.map((item) => ({
        // 一个插件可以注册多个入口（例如同一厂商的多个门户），标识必须逐个展示
        id: item.id,
        name: (nameCounts.get(item.name) ?? 0) > 1 ? `${item.name} · ${item.id}` : item.name,
        logo: item.logo,
        hintKey: "oauth.plugin_provider_hint",
        plugin: true,
      }));
    });

  return (
    <>
      <PageHeader title={t("oauth.title")} description={t("oauth.desc")} />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[...PROVIDERS, ...pluginProviders].map((p) => (
          <ProviderCard key={p.id} provider={p} configMissing={p.id === "google-ultra" && googleUltraMissing} />
        ))}
      </div>
    </>
  );
}
