// CPA GET /v8/management/credentials
export type RecentBucket = { time: string; success: number; failed: number };

export type AuthFileCooldown = {
  scope: "model" | "credential";
  model_key?: string;
  reason: string;
  retry_at: string;
  remaining_seconds: number;
  backoff_level?: number;
  http_status?: number;
};

export type AuthFile = {
  id: string;
  auth_index?: string;
  name: string;
  type?: string;
  provider?: string;
  // 多入口插件登录时记录的 OAuth 入口标识(v8)；内置与单入口凭据不返回
  oauth_provider?: string;
  label?: string;
  // unknown / active / pending / refreshing / error / disabled
  status?: string;
  status_message?: string;
  tos_appeal_url?: string;
  tos_appeal_url_text?: string;
  requires_sign_in?: boolean;
  renewal_state?: string;
  recovery_stage?: string;
  access_token_expires_at?: string;
  next_refresh_after?: string;
  refresh_error?: { code?: string; message?: string; http_status?: number };
  adopted?: boolean;
  inference_verified?: boolean;
  renewal_verified?: boolean;
  quota_blocked?: boolean;
  disabled?: boolean;
  unavailable?: boolean;
  runtime_only?: boolean;
  source?: string;
  path?: string;
  email?: string;
  account?: string;
  account_type?: string;
  project_id?: string;
  // 仅 codex 凭据返回,为 id_token 解出的声明
  id_token?: { chatgpt_account_id?: string; plan_type?: string };
  // 仅 codex 凭据返回的 SIWC 绑定摘要
  siwc_bind_supported?: boolean;
  use_siwc?: boolean;
  siwc_status?: "off" | "valid" | "invalid";
  siwc_bound?: boolean;
  siwc_expires_at?: string;
  // 仅 claude OAuth 凭据返回的订阅层级信息(v8)
  organization_type?: string;
  rate_limit_tier?: string;
  success?: number;
  failed?: number;
  recent_requests?: RecentBucket[];
  cooldowns?: AuthFileCooldown[] | null;
  priority?: number;
  weight?: number;
  note?: string;
  last_refresh?: string;
  updated_at?: string;
};

export function isAccountOnHold(f: AuthFile): boolean {
  return Boolean(f.disabled && (f.status_message === "account_on_hold" || f.refresh_error?.code === "account_on_hold"));
}

// 冷却只看 cooldowns;unavailable 但没有冷却记录的是 401、令牌过期等认证错误
export function authState(f: AuthFile): "disabled" | "sign_in" | "cooldown" | "error" | "ok" {
  if (f.disabled) return "disabled";
  if (f.requires_sign_in) return "sign_in";
  if (f.cooldowns?.length) return "cooldown";
  if (f.unavailable || f.status === "error") return "error";
  return "ok";
}

// Terminal renewal failure does not invalidate an access token that still works.
export function authUsable(f: AuthFile): boolean {
  return !f.disabled && !f.cooldowns?.length && !f.unavailable && f.status !== "error";
}
