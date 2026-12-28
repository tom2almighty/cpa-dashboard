import { expect, test } from "vitest";
import en from "@/i18n/locales/en.json";
import zhCN from "@/i18n/locales/zh-CN.json";
import {
  AUTH_APPLY_TO,
  AUTH_TYPE_FIELDS,
  AUTH_TYPES,
  GROUPS,
  managementKeyFromPatch,
  parseAuthRules,
  parseChannelEntries,
  parseIceServers,
  parsePatternRules,
  parseStringMap,
  parseValue,
  readPath,
} from "./settings";

// 词条以 endpoint 为键平铺在 config.fields 下,这里按字符串索引读取,失败信息里带上具体项
type ConfigLocale = {
  tabs: Record<string, string | undefined>;
  groups: Record<string, string | undefined>;
  sections: Record<string, Record<string, string | undefined> | undefined>;
  fields: Record<string, { label: string; hint: string } | undefined>;
  settings: Record<string, string | undefined>;
};

/** 配置页编辑器实际用到的 config.settings.* 词条 */
const SETTINGS_KEYS = [
  "copied_value",
  "copy_value",
  "secret_key_set",
  "secret_key_unset",
  "show_secret",
  "modified",
  "invalid_value",
  "list_add",
  "list_remove",
  "map_add",
  "map_key",
  "map_value",
  "map_empty",
  "map_invalid_json",
  "pattern_add",
  "pattern_regex",
  "pattern_replacement",
  "pattern_empty",
  "pattern_invalid_json",
  "auth_add_rule",
  "auth_rule",
  "auth_empty",
  "auth_invalid_json",
  "auth_match",
  "auth_apply_to",
  "auth_apply_hint",
  "auth_type",
  "auth_allow_insecure",
  "channel_add",
  "channel_name",
  "channel_remove",
  "channel_entry",
  "channel_entry_add",
  "channel_empty",
  "channel_invalid_json",
  "ice_invalid_json",
  "ice_server",
  "ice_urls",
  "ice_username",
  "ice_credential",
  "ice_secret_keep",
  "ice_add",
  "ice_empty",
  "ice_hint",
  ...AUTH_TYPES.map((type) => `auth_type_${type}`),
  ...AUTH_APPLY_TO.map((kind) => `auth_apply_${kind}`),
  ...Object.values(AUTH_TYPE_FIELDS)
    .flat()
    .map((field) => `auth_field_${field}`),
  ...new Set(
    GROUPS.flatMap((group) =>
      group.sections.flatMap((section) => section.items.flatMap((item) => item.entryFields ?? [])),
    ).map((field) => `entry_${field.key}`),
  ),
];

const locales: Record<string, ConfigLocale> = {
  "zh-CN": zhCN.config as unknown as ConfigLocale,
  en: en.config as unknown as ConfigLocale,
};
const endpoints = GROUPS.flatMap((group) =>
  group.sections.flatMap((section) => section.items.map((item) => item.endpoint)),
);

test("配置项 endpoint 不重复", () => {
  expect(new Set(endpoints).size).toBe(endpoints.length);
});

test("每个配置项的中英文 label 与 hint 齐全,且没有界面已移除的多余词条", () => {
  const missing: string[] = [];
  const stale: string[] = [];

  for (const [lang, locale] of Object.entries(locales)) {
    for (const endpoint of endpoints) {
      const entry = locale.fields[endpoint];
      if (!entry?.label?.trim()) missing.push(`${lang} ${endpoint} label`);
      if (!entry?.hint?.trim()) missing.push(`${lang} ${endpoint} hint`);
    }
    for (const endpoint of Object.keys(locale.fields)) {
      if (!endpoints.includes(endpoint)) stale.push(`${lang} ${endpoint}`);
    }
  }

  expect(missing).toEqual([]);
  expect(stale).toEqual([]);
});

test("select 配置项的每个 option 在中英文词条都有对应文案", () => {
  const missing: string[] = [];
  const selectSettings = GROUPS.flatMap((group) =>
    group.sections.flatMap((section) => section.items.filter((item) => item.type === "select")),
  );

  for (const [lang, locale] of Object.entries(locales)) {
    for (const setting of selectSettings) {
      const options = (locale.fields[setting.endpoint] as { options?: Record<string, string> } | undefined)?.options;
      for (const option of setting.options ?? []) {
        const optionKey = option === "" ? "default" : option;
        if (!options?.[optionKey]?.trim()) missing.push(`${lang} ${setting.endpoint}.options.${optionKey}`);
      }
    }
  }

  expect(missing).toEqual([]);
});

test("tab 名称、分组说明与小节标题中英文齐全", () => {
  const missing: string[] = [];

  for (const [lang, locale] of Object.entries(locales)) {
    for (const id of GROUPS.map((group) => group.id)) {
      if (!locale.tabs[id]) missing.push(`${lang} tabs.${id}`);
    }
    for (const group of GROUPS) {
      if (!locale.groups[group.id]) missing.push(`${lang} groups.${group.id}`);
      for (const section of group.sections) {
        if (!locale.sections[group.id]?.[section.id]) missing.push(`${lang} sections.${group.id}.${section.id}`);
      }
    }
  }

  expect(missing).toEqual([]);
});

test("auth-rules 只接受规则对象数组", () => {
  expect(parseValue("auth-rules", '[{"match":"https://x/","type":"bearer","token_env":"TOKEN"}]')).toEqual([
    { match: "https://x/", type: "bearer", token_env: "TOKEN" },
  ]);
  expect(parseValue("auth-rules", "[]")).toEqual([]);
  // 顶层不是数组、或数组里混入非对象,都视为非法
  expect(parseValue("auth-rules", '{"match":"https://x/"}')).toBeUndefined();
  expect(parseValue("auth-rules", '["https://x/"]')).toBeUndefined();
  expect(parseValue("auth-rules", "[[1]]")).toBeUndefined();
  expect(parseValue("auth-rules", "null")).toBeUndefined();
});

test("parseAuthRules 把空文本当作空数组,非法结构返回 null", () => {
  expect(parseAuthRules("")).toEqual([]);
  expect(parseAuthRules("   ")).toEqual([]);
  expect(parseAuthRules('[{"match":"https://x/"}]')).toEqual([{ match: "https://x/" }]);
  // 顶层不是数组、或数组里混入非对象,可视化编辑无从下手
  expect(parseAuthRules('{"match":"https://x/"}')).toBeNull();
  expect(parseAuthRules('["https://x/"]')).toBeNull();
  expect(parseAuthRules("{")).toBeNull();
});

test("parseChannelEntries 只接受「渠道 -> 条目数组」", () => {
  expect(parseChannelEntries('{"codex":[{"name":"gpt-6-sol","max-context-length":524288}]}')).toEqual({
    codex: [{ name: "gpt-6-sol", "max-context-length": 524288 }],
  });
  expect(parseChannelEntries("{}")).toEqual({});
  expect(parseChannelEntries("")).toEqual({});
  expect(parseChannelEntries('[{"codex":[]}]')).toBeNull();
  expect(parseChannelEntries('{"codex":{}}')).toBeNull();
  expect(parseChannelEntries('{"codex":["x"]}')).toBeNull();
  expect(parseChannelEntries("{")).toBeNull();
});

test("parseStringMap 只接受字符串键值对", () => {
  expect(parseStringMap('{"Claude Code":"Claude"}')).toEqual({ "Claude Code": "Claude" });
  expect(parseStringMap("{}")).toEqual({});
  expect(parseStringMap("")).toEqual({});
  expect(parseStringMap('{"a":"b","c":1}')).toBeNull();
  expect(parseStringMap('["a"]')).toBeNull();
  expect(parseStringMap("{")).toBeNull();
  expect(parseValue("string-map", '{"Claude Code":"Claude"}')).toEqual({ "Claude Code": "Claude" });
  expect(parseValue("string-map", '{"c":1}')).toBeUndefined();
});

test("parsePatternRules 规范化按序正则替换规则并过滤空白 pattern", () => {
  expect(parsePatternRules("")).toEqual([]);
  expect(
    parsePatternRules('[{"pattern":" (?i)opencode ","replacement":""},{"pattern":"   ","replacement":"x"}]'),
  ).toEqual([{ pattern: "(?i)opencode", replacement: "" }]);
  expect(parsePatternRules('[{"pattern":"foo"}]')).toEqual([{ pattern: "foo", replacement: "" }]);
  expect(parsePatternRules('{"pattern":"foo"}')).toBeNull();
  expect(parsePatternRules('[{"pattern":1}]')).toBeNull();
  expect(parsePatternRules('[{"pattern":"foo","replacement":1}]')).toBeNull();
  expect(parseValue("pattern-rules", '[{"pattern":"(?i)opencode","replacement":""}]')).toEqual([
    { pattern: "(?i)opencode", replacement: "" },
  ]);
  expect(parseValue("pattern-rules", "")).toBeUndefined();
  expect(parseValue("pattern-rules", '{"pattern":"foo"}')).toBeUndefined();
});

test("parseIceServers 规范化 URL 并保留凭据", () => {
  expect(parseIceServers("")).toEqual([]);
  expect(
    parseIceServers('[{"urls":[" stun:stun.example.com:3478 ",""],"username":" user ","credential":" secret "}]'),
  ).toEqual([{ urls: ["stun:stun.example.com:3478"], username: "user", credential: " secret " }]);
  // 没有 URL 的条目被丢弃
  expect(parseIceServers('[{"urls":[],"username":"user"}]')).toEqual([]);
  expect(parseIceServers('{"urls":["stun:x"]}')).toBeNull();
  expect(parseIceServers('[{"urls":"stun:x"}]')).toBeNull();
  expect(parseIceServers("[")).toBeNull();
});

test("parseValue 与可视化解析对同一份文本判断一致", () => {
  const text = '{"codex":[{"name":"gpt-6-sol"}]}';
  expect(parseValue("channel-entries", text)).toEqual(parseChannelEntries(text));
  expect(parseValue("channel-entries", '{"codex":{}}')).toBeUndefined();
  // 空文本在保存流程里表示「删除该项」,与可视化侧的「空对象」等价
  expect(parseValue("channel-entries", "")).toBeUndefined();
});

test("channel-entries 配置项都声明了 entryFields", () => {
  const items = GROUPS.flatMap((group) => group.sections.flatMap((section) => section.items)).filter(
    (item) => item.type === "channel-entries",
  );
  expect(items.length).toBeGreaterThan(0);
  expect(items.filter((item) => !item.entryFields?.length).map((item) => item.endpoint)).toEqual([]);
});

test("配置页编辑器用到的 config.settings 词条中英文齐全,且没有多余词条", () => {
  const missing: string[] = [];
  const stale: string[] = [];

  for (const [lang, locale] of Object.entries(locales)) {
    for (const key of SETTINGS_KEYS) {
      if (!locale.settings[key]?.trim()) missing.push(`${lang} settings.${key}`);
    }
    for (const key of Object.keys(locale.settings)) {
      if (!SETTINGS_KEYS.includes(key)) stale.push(`${lang} settings.${key}`);
    }
  }

  expect(missing).toEqual([]);
  expect(stale).toEqual([]);
});

test("select 配置项的每个 option 在中英文词条都有对应文案", () => {
  const missing: string[] = [];
  const selectSettings = GROUPS.flatMap((group) =>
    group.sections.flatMap((section) => section.items.filter((item) => item.type === "select")),
  );

  for (const [lang, locale] of Object.entries(locales)) {
    for (const setting of selectSettings) {
      const options = (locale.fields[setting.endpoint] as { options?: Record<string, string> } | undefined)?.options;
      for (const option of setting.options ?? []) {
        const optionKey = option === "" ? "default" : option;
        if (!options?.[optionKey]?.trim()) missing.push(`${lang} ${setting.endpoint}.options.${optionKey}`);
      }
    }
  }

  expect(missing).toEqual([]);
});

test("readPath 支持新版 canonical 路径以及历史别名回退", () => {
  const canonicalConfig = {
    upstream: {
      codex: {
        "disable-codex-cloaking": true,
      },
      claude: {
        "disable-claude-cloak-mode": true,
      },
    },
    client: {
      codex: {
        "optimize-multi-agent-v2": true,
      },
    },
    oauth: {
      providers: {
        claude: {
          "oauth-include-create-api-key": false,
        },
        antigravity: {
          "aicode-endpoint-mode": "auto",
          "skip-refresh-on-tos-violation": true,
        },
      },
    },
  };
  expect(readPath(canonicalConfig, "upstream/codex/disable-codex-cloaking")).toBe(true);
  expect(readPath(canonicalConfig, "upstream/claude/disable-claude-cloak-mode")).toBe(true);
  expect(readPath(canonicalConfig, "client/codex/optimize-multi-agent-v2")).toBe(true);
  expect(readPath(canonicalConfig, "oauth/providers/claude/oauth-include-create-api-key")).toBe(false);
  expect(readPath(canonicalConfig, "oauth/providers/antigravity/aicode-endpoint-mode")).toBe("auto");
  expect(readPath(canonicalConfig, "oauth/providers/antigravity/skip-refresh-on-tos-violation")).toBe(true);

  const legacyConfig = {
    claude: {
      "oauth-include-create-api-key": false,
    },
    oauth: {
      providers: {
        codex: {
          "disable-codex-cloaking": true,
          "optimize-multi-agent-v2": true,
        },
        claude: {
          "disable-claude-cloak-mode": true,
        },
      },
    },
  };
  expect(readPath(legacyConfig, "upstream/codex/disable-codex-cloaking")).toBe(true);
  expect(readPath(legacyConfig, "upstream/claude/disable-claude-cloak-mode")).toBe(true);
  expect(readPath(legacyConfig, "client/codex/optimize-multi-agent-v2")).toBe(true);
  expect(readPath(legacyConfig, "oauth/providers/claude/oauth-include-create-api-key")).toBe(false);
});

test("parseValue 支持 float 数值校验", () => {
  expect(parseValue("float", "0")).toBe(0);
  expect(parseValue("float", "0.5")).toBe(0.5);
  expect(parseValue("float", " 0.75 ")).toBe(0.75);
  expect(parseValue("float", "abc")).toBeUndefined();
  expect(parseValue("float", "1.")).toBeUndefined();
  expect(parseValue("float", "")).toBeUndefined();
});

test("readPath 读取新增 KV/Routing/Claude Cloak/Antigravity/Devin 路径", () => {
  const cfg = {
    server: {
      "kv-store": {
        "thought-signature-ttl": "24h",
        "sync-mode": "batch",
        "sync-interval": "5s",
        "ttl-refresh-threshold": 0.5,
      },
    },
    routing: {
      "session-affinity-rebind-on-models": ["claude-fable-5-2"],
    },
    upstream: {
      claude: {
        cloak: {
          entrypoint: "sdk-cli",
          "system-prompt-prefix": "prefix",
          "system-prompt-prefix-file": "/tmp/prefix.txt",
          "cache-ttl": "5m",
        },
      },
    },
    oauth: {
      providers: {
        antigravity: {
          "refresh-mode": "lazy",
          "refresh-lead": "5m",
          "gzip-request-min-bytes": 0,
          "preserve-stream-usage-metadata": true,
          "user-agent-platform": "darwin/arm64",
          "strict-hub-envelope": true,
          "connection-pool": {
            "reuse-within-turn": true,
            "share-with-probes": true,
          },
        },
        devin: {
          "model-level-cooling": true,
        },
      },
    },
  };
  expect(readPath(cfg, "server/kv-store/thought-signature-ttl")).toBe("24h");
  expect(readPath(cfg, "server/kv-store/sync-mode")).toBe("batch");
  expect(readPath(cfg, "server/kv-store/ttl-refresh-threshold")).toBe(0.5);
  expect(readPath(cfg, "routing/session-affinity-rebind-on-models")).toEqual(["claude-fable-5-2"]);
  expect(readPath(cfg, "upstream/claude/cloak/entrypoint")).toBe("sdk-cli");
  expect(readPath(cfg, "upstream/claude/cloak/cache-ttl")).toBe("5m");
  expect(readPath(cfg, "oauth/providers/antigravity/refresh-mode")).toBe("lazy");
  expect(readPath(cfg, "oauth/providers/antigravity/connection-pool/reuse-within-turn")).toBe(true);
  expect(readPath(cfg, "oauth/providers/devin/model-level-cooling")).toBe(true);
});

test("只有管理密钥字段会替换本地管理密钥", () => {
  expect(managementKeyFromPatch({ "management/secret-key": "new-secret" })).toBe("new-secret");
  expect(managementKeyFromPatch({ "server/github-token": "ghp_xxx" })).toBe("");
  expect(managementKeyFromPatch({ "server/github-token": "ghp_xxx", "management/secret-key": "new-secret" })).toBe(
    "new-secret",
  );
});

test("readPath 读取新增 Cooldown/Codex/Claude/Meta/Google Ultra/Multimedia 路径", () => {
  const cfg = {
    routing: { cooldown: { "status-code": 529 } },
    client: { codex: { "extra-user-agents": ["orca_desktop"] } },
    upstream: {
      claude: {
        "upstream-request-compression": true,
        cloak: { "caller-system-as-reminder": true },
      },
      meta: {
        "connection-pool": {
          enabled: true,
          "idle-conn-timeout": "60s",
          "max-idle-conns-per-host": 4,
        },
      },
    },
    oauth: {
      providers: {
        "google-ultra": {
          "client-id": "cid",
          "client-secret": "csec",
          "client-version": "app/1.0",
        },
      },
    },
    multimedia: { "codex-video": true },
  };
  expect(readPath(cfg, "routing/cooldown/status-code")).toBe(529);
  expect(readPath(cfg, "client/codex/extra-user-agents")).toEqual(["orca_desktop"]);
  expect(readPath(cfg, "upstream/claude/upstream-request-compression")).toBe(true);
  expect(readPath(cfg, "upstream/claude/cloak/caller-system-as-reminder")).toBe(true);
  expect(readPath(cfg, "upstream/meta/connection-pool/enabled")).toBe(true);
  expect(readPath(cfg, "upstream/meta/connection-pool/idle-conn-timeout")).toBe("60s");
  expect(readPath(cfg, "upstream/meta/connection-pool/max-idle-conns-per-host")).toBe(4);
  expect(readPath(cfg, "oauth/providers/google-ultra/client-id")).toBe("cid");
  expect(readPath(cfg, "oauth/providers/google-ultra/client-secret")).toBe("csec");
  expect(readPath(cfg, "oauth/providers/google-ultra/client-version")).toBe("app/1.0");
  expect(readPath(cfg, "multimedia/codex-video")).toBe(true);
});

test("readPath 支持 Claude header-defaults min-native-version canonical 与历史别名", () => {
  expect(
    readPath(
      { upstream: { claude: { "header-defaults": { "min-native-version": "2.1.321" } } } },
      "upstream/claude/header-defaults/min-native-version",
    ),
  ).toBe("2.1.321");
  expect(
    readPath(
      { oauth: { providers: { claude: { "header-defaults": { "min-native-version": "2.1.321" } } } } },
      "upstream/claude/header-defaults/min-native-version",
    ),
  ).toBe("2.1.321");
});
