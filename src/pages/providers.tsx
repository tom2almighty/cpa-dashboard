import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Pencil, Plus, RefreshCw, Settings2, SlidersHorizontal, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useState } from "react";
import { toast } from "sonner";
import { type EditorMode, ModeTabs } from "@/components/dual-mode-field";
import { HeadersEditor } from "@/components/headers-editor";
import { PageHeader } from "@/components/page-header";
import { RequestSparkline } from "@/components/sparkline";
import { EmptyRow, SkeletonRows } from "@/components/table-rows";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import i18n from "@/i18n";
import { useI18n } from "@/i18n/context";
import { api, CONFIG_KEY, configPath, configQuery, errorText, orNotFound } from "@/lib/api";
import {
  CLOAK_CACHE_TTLS,
  CLOAK_ENTRYPOINTS,
  CLOAK_MODES,
  DISABLE_IMAGE_GENERATION_MODES,
  type DisableImageGeneration,
  type FetchedModel,
  type Form,
  fetchProviderModels,
  formatModelRows,
  fromForm,
  groupTitle,
  identity,
  type Json,
  type KeyRow,
  KINDS,
  type Kind,
  list,
  newKeyRow,
  parseModelRows,
  str,
  testProviderConnectivity,
  toForm,
  usageGroup,
  validate,
} from "@/lib/provider-form";
import type { RecentBucket } from "@/lib/types";

type KeyUsage = { success: number; failed: number; recent_requests?: RecentBucket[] };

// /observability/usage/api-keys 按 provider 分组 -> "base_url|api_key"
function useKeyUsage() {
  return useQuery({
    queryKey: ["cpa", "api-key-usage"],
    queryFn: () => api<Record<string, Record<string, KeyUsage>>>("/v8/management/observability/usage/api-keys"),
    refetchInterval: 60_000,
    retry: false,
  });
}

// 一个分组可能有多个 Key,把它们的桶按位置相加
function usageOf(kind: Kind, item: Json, usage: Record<string, Record<string, KeyUsage>> | undefined): RecentBucket[] {
  const group = usage?.[usageGroup(kind, item)];
  if (!group) return [];
  const base = str(item["base-url"]).trim();
  const buckets: RecentBucket[] = [];
  for (const k of list(item.keys)) {
    (group[`${base}|${str(k["api-key"]).trim()}`]?.recent_requests ?? []).forEach((b, i) => {
      const acc = buckets[i] ?? { time: b.time, success: 0, failed: 0 };
      buckets[i] = { time: acc.time, success: acc.success + b.success, failed: acc.failed + b.failed };
    });
  }
  return buckets;
}

// v8: /config/api-keys/<provider> 整体替换;写前重新读取,只有 404 视为空列表,避免读失败后覆盖掉其它分组
async function mutateList(kind: Kind, change: (items: Json[]) => Json[]) {
  const path = configPath("api-keys", kind.endpoint);
  const updated = change(list(await api<Json[]>(path).catch(orNotFound([]))));
  if (updated.length > 0) await api(path, { method: "PUT", body: updated });
  else await api(path, { method: "DELETE" }).catch(orNotFound(null));
}

function findIndex(items: Json[], target: Json): number {
  const i = items.findIndex((x) => identity(x) === identity(target));
  if (i < 0) throw new Error(i18n.t("providers.err_stale"));
  return i;
}

type EditorRow = { id: string; name: string; alias: string };

const newRow = (name: string, alias = ""): EditorRow => ({ id: Math.random().toString(36).slice(2), name, alias });

function ModelMappingEditor({
  kind,
  form,
  update,
}: {
  kind: Kind;
  form: Form;
  update: (patch: Partial<Form>) => void;
}) {
  const { t } = useI18n();
  const [fetchedModels, setFetchedModels] = useState<FetchedModel[]>([]);
  const [isFetching, setIsFetching] = useState(false);
  const [textMode, setTextMode] = useState(false);
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<EditorRow[]>(() => parseModelRows(form.models).map((r) => newRow(r.name, r.alias)));

  const syncToForm = (nextRows: EditorRow[]) => {
    setRows(nextRows);
    update({ models: formatModelRows(nextRows) });
  };

  const handleFetch = async () => {
    setIsFetching(true);
    try {
      const key = form.keys[0]?.["api-key"].trim() ?? "";
      if ((kind.openai || kind.baseUrlRequired) && !form.baseUrl.trim()) {
        toast.error(t("providers.base_url_required"));
        return;
      }
      const list = await fetchProviderModels(kind, form.baseUrl, key, form.headers);
      if (list.length === 0) {
        toast.info(t("providers.no_models_fetched"));
      } else {
        setFetchedModels(list);
        toast.success(t("providers.fetch_models_success", { count: list.length }));
      }
    } catch (err) {
      toast.error((err as Error).message || t("providers.fetch_models_failed"));
    } finally {
      setIsFetching(false);
    }
  };

  // 已添加的模型在下拉里打勾;输入的名字不在列表里时追加为一项,选中即作为自定义模型添加
  const displayNames = new Map(fetchedModels.filter((m) => m.displayName).map((m) => [m.id, m.displayName as string]));
  const fetchedIds = fetchedModels.map((m) => m.id);
  const selected = [...new Set(rows.map((r) => r.name))];
  const known = [...new Set([...fetchedIds, ...selected])];
  const typed = query.trim();
  const creatable = typed && !known.includes(typed) ? typed : "";
  const items = creatable ? [...known, creatable] : known;

  const select = (names: string[]) => {
    const kept = rows.filter((r) => names.includes(r.name));
    syncToForm([...kept, ...names.filter((n) => !kept.some((r) => r.name === n)).map((n) => newRow(n))]);
  };

  const handleAddAll = () => {
    const toAdd = fetchedIds.filter((m) => !selected.includes(m));
    select([...selected, ...toAdd]);
    toast.success(t("providers.models_added", { count: toAdd.length }));
  };

  const setAlias = (id: string, alias: string) => {
    syncToForm(rows.map((r) => (r.id === id ? { ...r, alias } : r)));
  };

  const removeRow = (id: string) => {
    syncToForm(rows.filter((r) => r.id !== id));
  };

  // 切回列表模式时用文本重新解析,文本模式下改过的内容不会丢
  const setMode = (mode: EditorMode) => {
    const nextText = mode === "text";
    if (nextText === textMode) return;
    if (!nextText) setRows(parseModelRows(form.models).map((r) => newRow(r.name, r.alias)));
    setTextMode(nextText);
  };

  const p = kind.endpoint;

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Label htmlFor={`${p}-models`}>{t("providers.mapping_label")}</Label>
          <p className="text-xs text-muted-foreground">{t("providers.mapping_hint")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleFetch}
            disabled={isFetching}
            className="h-7 text-xs"
          >
            {isFetching ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />}
            {fetchedModels.length > 0
              ? t("providers.refetch_models", { count: fetchedModels.length })
              : t("providers.fetch_models_short")}
          </Button>
          <ModeTabs mode={textMode ? "text" : "visual"} onChange={setMode} />
        </div>
      </div>

      {textMode ? (
        <>
          <Textarea
            id={`${p}-models`}
            value={form.models}
            onChange={(e) => update({ models: e.target.value })}
            className="min-h-24 font-mono text-sm"
            placeholder={"gpt-4o => 4o\ngpt-4o-mini"}
          />
          <p className="text-xs text-muted-foreground">{t("providers.mapping_text_hint")}</p>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <Combobox
              multiple
              autoHighlight
              items={items}
              // 默认过滤不去空格,粘贴的模型名常带尾随空格;同时按显示名匹配
              filter={(m: string, q) => {
                const needle = q.trim().toLowerCase();
                if (!needle) return true;
                return (
                  m.toLowerCase().includes(needle) || (displayNames.get(m)?.toLowerCase().includes(needle) ?? false)
                );
              }}
              value={selected}
              onValueChange={select}
              inputValue={query}
              onInputValueChange={setQuery}
              onOpenChange={(open, details) => {
                // 勾选后不收起,方便连续选多个
                if (!open && details.reason === "item-press") details.cancel();
              }}
            >
              <ComboboxInput
                id={`${p}-models`}
                placeholder={
                  fetchedModels.length > 0
                    ? t("providers.search_fetched", { count: fetchedModels.length })
                    : t("providers.enter_model")
                }
                className="flex-1"
                onKeyDown={(e) => {
                  // 没有高亮项时回车会提交外层表单
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
                }}
              />
              <ComboboxContent>
                <ComboboxEmpty>{t("providers.combobox_empty")}</ComboboxEmpty>
                <ComboboxList>
                  {(m: string) => {
                    const displayName = displayNames.get(m);
                    return (
                      <ComboboxItem key={m} value={m} className="font-mono text-xs">
                        {m === creatable ? (
                          <>
                            <Plus className="size-3.5" />
                            {t("providers.add_custom", { name: m })}
                          </>
                        ) : (
                          <span className="flex min-w-0 items-baseline gap-1.5">
                            <span className="truncate">{m}</span>
                            {displayName && (
                              <span className="truncate font-sans text-muted-foreground">{displayName}</span>
                            )}
                          </span>
                        )}
                      </ComboboxItem>
                    );
                  }}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
            {fetchedModels.length > 0 && (
              <Button
                type="button"
                variant="outline"
                onClick={handleAddAll}
                disabled={fetchedIds.every((m) => selected.includes(m))}
                className="shrink-0"
              >
                {t("providers.add_all")}
              </Button>
            )}
          </div>

          {rows.length > 0 && (
            <div className="grid gap-1.5">
              <div className="grid grid-cols-[1fr_1fr_auto] gap-2 px-1 text-xs font-medium text-muted-foreground">
                <span>{t("providers.upstream_model")}</span>
                <span>{t("providers.mapped_alias")}</span>
                <span className="w-6" />
              </div>
              <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                {rows.map((r) => (
                  <li key={r.id} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
                    <span className="truncate px-1 font-mono text-xs" title={r.name}>
                      {r.name}
                    </span>
                    <Input
                      aria-label={t("providers.alias_aria", { name: r.name })}
                      value={r.alias}
                      placeholder={t("providers.alias_placeholder")}
                      onChange={(e) => setAlias(r.id, e.target.value)}
                      className="h-8 font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => removeRow(r.id)}
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={t("providers.remove_aria", { name: r.name })}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// 键级编辑:api-key / weight / proxy-url 三个必填项,websockets 与 cloak.mode 只在该渠道支持时出现
function KeyRowsEditor({ kind, form, update }: { kind: Kind; form: Form; update: (patch: Partial<Form>) => void }) {
  const { t } = useI18n();
  const setRow = (index: number, patch: Partial<KeyRow>) =>
    update({ keys: form.keys.map((row, i) => (i === index ? { ...row, ...patch } : row)) });

  return (
    <div className="grid gap-2">
      <Label>{t("providers.keys")}</Label>
      {form.keys.map((row, index) => (
        <div key={row.id} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_5rem_auto]">
          <Input
            value={row["api-key"]}
            onChange={(e) => setRow(index, { "api-key": e.target.value })}
            placeholder={t("providers.key_placeholder")}
            aria-label={t("providers.key_named", { n: index + 1 })}
            className="font-mono text-xs sm:col-span-1"
          />
          <Input
            value={row.weight}
            onChange={(e) => setRow(index, { weight: e.target.value })}
            inputMode="numeric"
            placeholder={t("providers.weight")}
            aria-label={t("providers.weight_named", { n: index + 1 })}
            className="font-mono text-xs"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="justify-self-end text-muted-foreground hover:text-destructive"
            aria-label={t("providers.remove_key_named", { n: index + 1 })}
            onClick={() => update({ keys: form.keys.filter((_, i) => i !== index) })}
          >
            <Trash2 />
          </Button>
          <div className="grid gap-2 sm:col-span-3 sm:grid-cols-2">
            <Input
              value={row["proxy-url"]}
              onChange={(e) => setRow(index, { "proxy-url": e.target.value })}
              placeholder={t("providers.key_proxy_placeholder")}
              aria-label={t("providers.key_proxy_named", { n: index + 1 })}
              className="font-mono text-xs"
            />
            <Input
              value={row.accountId}
              onChange={(e) => setRow(index, { accountId: e.target.value })}
              placeholder={t("providers.key_account_id_placeholder")}
              aria-label={t("providers.key_account_id_named", { n: index + 1 })}
              className="font-mono text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-4 sm:col-span-3">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span>{t("providers.connection_pool")}</span>
              <Select
                items={[
                  { value: "", label: t("providers.inherit") },
                  { value: "true", label: t("common.enabled") },
                  { value: "false", label: t("providers.disabled") },
                ]}
                value={row.connectionPool || null}
                onValueChange={(value) => setRow(index, { connectionPool: (value ?? "") as KeyRow["connectionPool"] })}
              >
                <SelectTrigger
                  className="h-7 w-28 text-xs"
                  aria-label={t("providers.connection_pool_named", { n: index + 1 })}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t("providers.inherit")}</SelectItem>
                  <SelectItem value="true">{t("common.enabled")}</SelectItem>
                  <SelectItem value="false">{t("providers.disabled")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {kind.websockets && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  checked={row.websockets}
                  onCheckedChange={(checked) => setRow(index, { websockets: checked })}
                  aria-label={t("providers.websockets_named", { n: index + 1 })}
                />
                <span>{t("providers.websockets")}</span>
              </div>
            )}
            {kind.httpToWebsockets && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  checked={row.httpToWebsockets}
                  onCheckedChange={(checked) => setRow(index, { httpToWebsockets: checked })}
                  aria-label={t("providers.http_to_websockets_named", { n: index + 1 })}
                />
                <span>{t("providers.http_to_websockets")}</span>
              </div>
            )}
            {kind.disableImageGeneration && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{t("providers.disable_image_generation")}</span>
                <Select
                  items={DISABLE_IMAGE_GENERATION_MODES.map((mode) => ({
                    value: mode,
                    label: mode
                      ? t(`config.fields.multimedia/disable-image-generation.options.${mode}` as never)
                      : t("providers.inherit"),
                  }))}
                  value={row.disableImageGeneration || null}
                  onValueChange={(value) =>
                    setRow(index, { disableImageGeneration: (value ?? "") as DisableImageGeneration })
                  }
                >
                  <SelectTrigger
                    className="h-7 w-32 text-xs"
                    aria-label={t("providers.disable_image_generation_named", { n: index + 1 })}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">{t("providers.inherit")}</SelectItem>
                    {DISABLE_IMAGE_GENERATION_MODES.filter(Boolean).map((mode) => (
                      <SelectItem key={mode} value={mode}>
                        {t(`config.fields.multimedia/disable-image-generation.options.${mode}` as never)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {kind.nativeToolSearch && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  checked={row.nativeToolSearch}
                  onCheckedChange={(checked) => setRow(index, { nativeToolSearch: checked })}
                  aria-label={t("providers.native_tool_search_named", { n: index + 1 })}
                />
                <span>{t("providers.native_tool_search")}</span>
              </div>
            )}
            {kind.cloak && (
              <>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t("providers.cloak_mode")}</span>
                  <Select
                    items={CLOAK_MODES.map((mode) => ({
                      value: mode,
                      label: mode ? t(`providers.cloak_${mode}`) : t("providers.cloak_inherit"),
                    }))}
                    value={row.cloakMode || null}
                    onValueChange={(value) => setRow(index, { cloakMode: value ?? "" })}
                  >
                    <SelectTrigger
                      className="h-7 w-28 text-xs"
                      aria-label={t("providers.cloak_named", { n: index + 1 })}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{t("providers.cloak_inherit")}</SelectItem>
                      {CLOAK_MODES.filter(Boolean).map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {t(`providers.cloak_${mode}` as never)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t("providers.cloak_entrypoint")}</span>
                  <Select
                    items={CLOAK_ENTRYPOINTS.map((ep) => ({
                      value: ep,
                      label: ep
                        ? t(`providers.cloak_entrypoint_${ep.replace(/-/g, "_")}` as never)
                        : t("providers.cloak_inherit"),
                    }))}
                    value={row.cloakEntrypoint || null}
                    onValueChange={(value) => setRow(index, { cloakEntrypoint: value ?? "" })}
                  >
                    <SelectTrigger
                      className="h-7 w-28 text-xs"
                      aria-label={t("providers.cloak_entrypoint_named", { n: index + 1 })}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{t("providers.cloak_inherit")}</SelectItem>
                      {CLOAK_ENTRYPOINTS.filter(Boolean).map((ep) => (
                        <SelectItem key={ep} value={ep}>
                          {t(`providers.cloak_entrypoint_${ep.replace(/-/g, "_")}` as never)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t("providers.cloak_cache_ttl")}</span>
                  <Select
                    items={CLOAK_CACHE_TTLS.map((ttl) => ({
                      value: ttl,
                      label: ttl ? t(`providers.cloak_cache_ttl_${ttl}` as never) : t("providers.cloak_inherit"),
                    }))}
                    value={row.cloakCacheTtl || null}
                    onValueChange={(value) => setRow(index, { cloakCacheTtl: value ?? "" })}
                  >
                    <SelectTrigger
                      className="h-7 w-24 text-xs"
                      aria-label={t("providers.cloak_cache_ttl_named", { n: index + 1 })}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{t("providers.cloak_inherit")}</SelectItem>
                      {CLOAK_CACHE_TTLS.filter(Boolean).map((ttl) => (
                        <SelectItem key={ttl} value={ttl}>
                          {t(`providers.cloak_cache_ttl_${ttl}` as never)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t("providers.cloak_caller_system_as_reminder")}</span>
                  <Select
                    items={[
                      { value: "", label: t("providers.cloak_inherit") },
                      { value: "true", label: t("common.enabled") },
                      { value: "false", label: t("providers.disabled") },
                    ]}
                    value={row.cloakCallerSystemAsReminder || null}
                    onValueChange={(value) =>
                      setRow(index, {
                        cloakCallerSystemAsReminder: (value ?? "") as KeyRow["cloakCallerSystemAsReminder"],
                      })
                    }
                  >
                    <SelectTrigger
                      className="h-7 w-24 text-xs"
                      aria-label={t("providers.cloak_caller_system_as_reminder_named", { n: index + 1 })}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{t("providers.cloak_inherit")}</SelectItem>
                      <SelectItem value="true">{t("common.enabled")}</SelectItem>
                      <SelectItem value="false">{t("providers.disabled")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </>
            )}
          </div>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        onClick={() => update({ keys: [...form.keys, newKeyRow()] })}
      >
        <Plus />
        {t("providers.add_key")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("providers.keys_hint")}</p>
      {kind.websockets && <p className="text-xs text-muted-foreground">{t("providers.websockets_hint")}</p>}
      {kind.httpToWebsockets && (
        <p className="text-xs text-muted-foreground">{t("providers.http_to_websockets_hint")}</p>
      )}
      {kind.cloak && <p className="text-xs text-muted-foreground">{t("providers.cloak_hint")}</p>}
      {kind.nativeToolSearch && (
        <p className="text-xs text-muted-foreground">{t("providers.native_tool_search_hint")}</p>
      )}
      <p className="text-xs text-muted-foreground">{t("providers.connection_pool_key_hint")}</p>
    </div>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function EditDialog({
  kind: initialKind,
  target,
  onClose,
}: {
  kind: Kind;
  // null 表示新增
  target: Json | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  // 新增时类型是表单第一项，切换类型会重置为该类型的空表单
  const [kind, setKind] = useState(initialKind);
  const emptyForm = useCallback((): Form => {
    const next = toForm({});
    next.keys = [newKeyRow()];
    return next;
  }, []);
  const [form, setForm] = useState<Form>(() => (target ? toForm(target) : emptyForm()));
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"basic" | "advanced">("basic");
  const update = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const changeKind = (next: Kind) => {
    if (next.endpoint === kind.endpoint) return;
    setKind(next);
    setForm(emptyForm());
    setTab("basic");
    setError(null);
    setTestResult(null);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testProviderConnectivity(kind, form);
      setTestResult(res);
      if (res.ok) toast.success(t("providers.test_ok", { message: res.message }));
      else toast.error(t("providers.test_failed_msg", { message: res.message }));
    } catch (err: unknown) {
      setTestResult({ ok: false, message: (err as Error).message });
      toast.error((err as Error).message);
    } finally {
      setTesting(false);
    }
  };
  const save = useMutation({
    mutationFn: () =>
      mutateList(kind, (items) => {
        if (!target) return [...items, fromForm(kind, form, {})];
        const i = findIndex(items, target);
        items[i] = fromForm(kind, form, items[i]);
        return items;
      }),
    onSuccess: () => {
      toast.success(target ? t("providers.saved") : t("providers.added"));
      queryClient.invalidateQueries({ queryKey: CONFIG_KEY });
      onClose();
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const message = validate(kind, form);
    setError(message);
    if (!message) save.mutate();
  }

  const p = kind.endpoint;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* 固定高度：切换页签时内容高度不同，居中弹窗会上下跳动 */}
      <DialogContent className="flex h-[85svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{target ? `${t("providers.edit")} ${kind.label}` : t("providers.add")}</DialogTitle>
        </DialogHeader>
        <form key={kind.endpoint} id={`form-${p}`} onSubmit={submit} className="flex min-h-0 flex-1 flex-col gap-3">
          <Tabs value={tab} onValueChange={(value) => value && setTab(value as typeof tab)} className="min-h-0 flex-1">
            <TabsList className="self-start" aria-label={t("providers.tab_group_label")}>
              <TabsTrigger value="basic" className="gap-1.5">
                <Settings2 className="size-3.5" />
                {t("providers.tab_basic")}
              </TabsTrigger>
              <TabsTrigger value="advanced" className="gap-1.5">
                <SlidersHorizontal className="size-3.5" />
                {t("providers.tab_advanced")}
              </TabsTrigger>
            </TabsList>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <TabsContent value="basic" className="grid gap-4">
                {!target && (
                  <Field id={`${p}-type`} label={t("providers.type")}>
                    <Select
                      items={KINDS.map((item) => ({ value: item.endpoint, label: item.label }))}
                      value={kind.endpoint}
                      onValueChange={(value) => {
                        const next = KINDS.find((item) => item.endpoint === value);
                        if (next) changeKind(next);
                      }}
                    >
                      <SelectTrigger id={`${p}-type`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {KINDS.map((item) => (
                          <SelectItem key={item.endpoint} value={item.endpoint}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
                <Field
                  id={`${p}-name`}
                  label={t("common.name")}
                  hint={kind.openai ? t("providers.name_hint") : t("providers.group_name_hint")}
                >
                  <Input id={`${p}-name`} value={form.name} onChange={(e) => update({ name: e.target.value })} />
                </Field>
                <Field
                  id={`${p}-base`}
                  label={t("providers.th_base_url")}
                  hint={kind.openai || kind.baseUrlRequired ? undefined : t("providers.base_url_hint")}
                >
                  <Input id={`${p}-base`} value={form.baseUrl} onChange={(e) => update({ baseUrl: e.target.value })} />
                </Field>
                <KeyRowsEditor kind={kind} form={form} update={update} />
                {!kind.perKeyProxyOnly && (
                  <Field id={`${p}-proxy`} label={t("providers.proxy")} hint={t("providers.proxy_hint")}>
                    <Input
                      id={`${p}-proxy`}
                      value={form.proxyUrl}
                      onChange={(e) => update({ proxyUrl: e.target.value })}
                      placeholder="socks5://127.0.0.1:1080"
                    />
                  </Field>
                )}
                <ModelMappingEditor kind={kind} form={form} update={update} />
              </TabsContent>

              <TabsContent value="advanced" className="grid gap-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field id={`${p}-prefix`} label={t("providers.prefix")} hint={t("providers.prefix_hint")}>
                    <Input
                      id={`${p}-prefix`}
                      value={form.prefix}
                      onChange={(e) => update({ prefix: e.target.value })}
                    />
                  </Field>
                  <Field id={`${p}-priority`} label={t("providers.priority")} hint={t("providers.priority_hint")}>
                    <Input
                      id={`${p}-priority`}
                      inputMode="numeric"
                      value={form.priority}
                      onChange={(e) => update({ priority: e.target.value })}
                    />
                  </Field>
                </div>
                <Field id={`${p}-account-id`} label={t("providers.account_id")} hint={t("providers.account_id_hint")}>
                  <Input
                    id={`${p}-account-id`}
                    value={form.accountId}
                    placeholder={t("providers.account_id_placeholder")}
                    onChange={(e) => update({ accountId: e.target.value })}
                    className="font-mono"
                  />
                </Field>
                {kind.endpoint === "vertex" && (
                  <>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field id={`${p}-openapi`} label={t("providers.openapi")} hint={t("providers.openapi_hint")}>
                        <Select
                          items={[
                            { value: "", label: t("providers.inherit") },
                            { value: "true", label: t("common.enabled") },
                            { value: "false", label: t("providers.disabled") },
                          ]}
                          value={form.openapi || null}
                          onValueChange={(value) => update({ openapi: (value ?? "") as Form["openapi"] })}
                        >
                          <SelectTrigger id={`${p}-openapi`} className="w-40">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="">{t("providers.inherit")}</SelectItem>
                            <SelectItem value="true">{t("common.enabled")}</SelectItem>
                            <SelectItem value="false">{t("providers.disabled")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                      <Field
                        id={`${p}-openapi-location`}
                        label={t("providers.openapi_location")}
                        hint={t("providers.openapi_location_hint")}
                      >
                        <Input
                          id={`${p}-openapi-location`}
                          value={form.openapiLocation}
                          placeholder="us-central1"
                          onChange={(e) => update({ openapiLocation: e.target.value })}
                        />
                      </Field>
                    </div>
                    <div className="flex items-start justify-between gap-3 rounded-md border p-3">
                      <div className="grid gap-1">
                        <Label htmlFor={`${p}-stream-fc-args`}>{t("providers.stream_function_call_arguments")}</Label>
                        <p className="text-xs text-muted-foreground">
                          {t("providers.stream_function_call_arguments_hint")}
                        </p>
                      </div>
                      <Switch
                        id={`${p}-stream-fc-args`}
                        checked={form.streamFunctionCallArguments}
                        onCheckedChange={(checked) => update({ streamFunctionCallArguments: checked })}
                      />
                    </div>
                  </>
                )}
                {kind.disableImageGeneration && (
                  <Field
                    id={`${p}-disable-image-gen`}
                    label={t("providers.disable_image_generation")}
                    hint={t("providers.disable_image_generation_hint")}
                  >
                    <Select
                      items={DISABLE_IMAGE_GENERATION_MODES.map((mode) => ({
                        value: mode,
                        label: mode
                          ? t(`config.fields.multimedia/disable-image-generation.options.${mode}` as never)
                          : t("providers.inherit"),
                      }))}
                      value={form.disableImageGeneration || null}
                      onValueChange={(value) =>
                        update({ disableImageGeneration: (value ?? "") as DisableImageGeneration })
                      }
                    >
                      <SelectTrigger id={`${p}-disable-image-gen`} className="w-48">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="">{t("providers.inherit")}</SelectItem>
                        {DISABLE_IMAGE_GENERATION_MODES.filter(Boolean).map((mode) => (
                          <SelectItem key={mode} value={mode}>
                            {t(`config.fields.multimedia/disable-image-generation.options.${mode}` as never)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
                {kind.allowVertexSignatures && (
                  <div className="flex items-start justify-between gap-3 rounded-md border p-3">
                    <div className="grid gap-1">
                      <Label htmlFor={`${p}-vertex-sig`}>{t("providers.allow_vertex_signatures")}</Label>
                      <p className="text-xs text-muted-foreground">{t("providers.allow_vertex_signatures_hint")}</p>
                    </div>
                    <Switch
                      id={`${p}-vertex-sig`}
                      checked={form.allowVertexSignatures}
                      onCheckedChange={(checked) => update({ allowVertexSignatures: checked })}
                    />
                  </div>
                )}
                {!kind.openai && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      id={`${p}-cooling`}
                      label={t("providers.disable_cooling")}
                      hint={t("providers.disable_cooling_hint")}
                    >
                      <Select
                        items={[
                          { value: "", label: t("providers.inherit") },
                          { value: "true", label: t("common.enabled") },
                          { value: "false", label: t("providers.disabled") },
                        ]}
                        value={form.disableCooling || null}
                        onValueChange={(value) => update({ disableCooling: (value ?? "") as Form["disableCooling"] })}
                      >
                        <SelectTrigger id={`${p}-cooling`} className="w-40">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="">{t("providers.inherit")}</SelectItem>
                          <SelectItem value="true">{t("common.enabled")}</SelectItem>
                          <SelectItem value="false">{t("providers.disabled")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field
                      id={`${p}-retry`}
                      label={t("providers.request_retry")}
                      hint={t("providers.request_retry_hint")}
                    >
                      <Input
                        id={`${p}-retry`}
                        inputMode="numeric"
                        value={form.requestRetry}
                        placeholder={t("providers.inherit")}
                        onChange={(e) => update({ requestRetry: e.target.value })}
                      />
                    </Field>
                  </div>
                )}
                {!kind.openai && (
                  <Field
                    id={`${p}-excluded`}
                    label={t("providers.excluded_models")}
                    hint={t("providers.excluded_hint")}
                  >
                    <Textarea
                      id={`${p}-excluded`}
                      value={form.excluded}
                      onChange={(e) => update({ excluded: e.target.value })}
                      className="min-h-16 font-mono text-sm"
                    />
                  </Field>
                )}
                <div className="grid gap-3 rounded-md border p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="grid gap-1">
                      <Label htmlFor={`${p}-pool`}>{t("providers.connection_pool")}</Label>
                      <p className="text-xs text-muted-foreground">{t("providers.connection_pool_hint")}</p>
                    </div>
                    <Switch
                      id={`${p}-pool`}
                      checked={form.connectionPool}
                      onCheckedChange={(checked) => update({ connectionPool: checked })}
                    />
                  </div>
                  {form.connectionPool && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Field
                        id={`${p}-pool-idle`}
                        label={t("providers.connection_pool_idle")}
                        hint={t("providers.connection_pool_idle_hint")}
                      >
                        <Input
                          id={`${p}-pool-idle`}
                          value={form.connectionPoolIdle}
                          placeholder="300s"
                          className="font-mono"
                          onChange={(e) => update({ connectionPoolIdle: e.target.value })}
                        />
                      </Field>
                      <Field
                        id={`${p}-pool-max-idle`}
                        label={t("providers.connection_pool_max_idle")}
                        hint={t("providers.connection_pool_max_idle_hint")}
                      >
                        <Input
                          id={`${p}-pool-max-idle`}
                          inputMode="numeric"
                          value={form.connectionPoolMaxIdle}
                          placeholder="2"
                          className="font-mono"
                          onChange={(e) => update({ connectionPoolMaxIdle: e.target.value })}
                        />
                      </Field>
                    </div>
                  )}
                </div>
                <HeadersEditor
                  id={`${p}-headers`}
                  value={form.headers}
                  onChange={(text) => update({ headers: text })}
                  label={t("providers.extra_headers")}
                  hint={t("providers.headers_hint")}
                />
              </TabsContent>
            </div>
          </Tabs>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </form>
        <DialogFooter className="flex-row items-center justify-between sm:justify-between">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={testing}
              onClick={handleTest}
              className="h-8 text-xs"
            >
              {testing ? <Spinner className="size-3" /> : <Activity className="size-3" />}
              {testing ? t("providers.testing") : t("providers.test_connectivity")}
            </Button>
            {testResult && (
              <span
                className={`max-w-44 truncate text-xs ${testResult.ok ? "text-success" : "text-destructive"}`}
                title={testResult.message}
              >
                {testResult.message}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" form={`form-${p}`} disabled={save.isPending}>
              {save.isPending && <Spinner />}
              {t("common.save")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 一行 = 某个类型下的一个提供商分组；类型跟着行走，所以列表可以混合展示 */
interface ProviderRow {
  kind: Kind;
  item: Json;
}

function rowKey(row: ProviderRow): string {
  return `${row.kind.endpoint}:${identity(row.item)}`;
}

// 代理地址可能很长（含账号密码、路径或查询参数），列表里只展示前缀，完整值放在 title
function shortProxy(value: string): string {
  const url = value.trim();
  if (!url) return "—";
  return url.length > 30 ? `${url.slice(0, 29)}…` : url;
}

function ProvidersList({ rows, isPending }: { rows: ProviderRow[]; isPending: boolean }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const usage = useKeyUsage();
  const [editing, setEditing] = useState<ProviderRow | null>(null);
  const [deleting, setDeleting] = useState<ProviderRow | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: CONFIG_KEY });

  const handleTestItem = async (row: ProviderRow) => {
    const id = rowKey(row);
    setTestingId(id);
    try {
      const f = toForm(row.item);
      const res = await testProviderConnectivity(row.kind, f);
      if (res.ok) toast.success(t("providers.test_ok", { message: res.message }));
      else toast.error(t("providers.test_failed_msg", { message: res.message }));
    } catch (e: unknown) {
      toast.error((e as Error).message || t("providers.test_failed"));
    } finally {
      setTestingId(null);
    }
  };
  const remove = useMutation({
    mutationFn: (row: ProviderRow) =>
      mutateList(row.kind, (all) => {
        const i = findIndex(all, row.item);
        return all.filter((_, j) => j !== i);
      }),
    onSuccess: () => {
      toast.success(t("providers.deleted"));
      setDeleting(null);
      refresh();
    },
  });

  // 只有 OpenAI 兼容分组支持 disabled
  const toggle = useMutation({
    mutationFn: (row: ProviderRow) =>
      mutateList(row.kind, (all) => {
        const i = findIndex(all, row.item);
        const next = { ...all[i] };
        if (next.disabled) delete next.disabled;
        else next.disabled = true;
        all[i] = next;
        return all;
      }),
    onSuccess: refresh,
  });

  const columns = 9;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-24">{t("providers.th_kind")}</TableHead>
            <TableHead>{t("providers.th_group")}</TableHead>
            <TableHead>{t("providers.th_base_url")}</TableHead>
            <TableHead className="text-right">{t("providers.th_key_count")}</TableHead>
            <TableHead className="text-right">{t("providers.th_model_count")}</TableHead>
            <TableHead className="w-40">{t("providers.th_proxy")}</TableHead>
            <TableHead>{t("providers.th_status")}</TableHead>
            <TableHead>{t("providers.th_recent")}</TableHead>
            <TableHead className="w-28">
              <span className="sr-only">{t("common.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isPending ? (
            <SkeletonRows columns={columns} />
          ) : rows.length === 0 ? (
            <EmptyRow columns={columns}>{t("providers.empty_all")}</EmptyRow>
          ) : (
            rows.map((row) => {
              const item = row.item;
              const title = groupTitle(item) || t("providers.unnamed_group");
              return (
                <TableRow key={rowKey(row)} className={item.disabled ? "text-muted-foreground" : undefined}>
                  <TableCell>
                    <Badge variant="outline" className="font-sans">
                      {row.kind.label}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-medium">
                    {title}
                    {str(item.prefix) && (
                      <Badge variant="outline" className="ml-2 font-sans">
                        {str(item.prefix)}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-72 truncate text-muted-foreground" title={str(item["base-url"])}>
                    {str(item["base-url"]) || t("providers.official_url")}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{list(item.keys).length}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {list(item.models).length || t("common.all")}
                    {list(item["excluded-models"]).length > 0 && (
                      <span className="text-muted-foreground">
                        {t("providers.excluded_count", { count: list(item["excluded-models"]).length })}
                      </span>
                    )}
                  </TableCell>
                  {/* 分组代理与启用状态是两回事：OpenAI 兼容只有密钥级代理，启用开关也只对它有效 */}
                  <TableCell className="w-40 max-w-40 text-muted-foreground">
                    <span
                      className="block truncate"
                      title={row.kind.openai ? t("providers.proxy_per_key") : str(item["proxy-url"])}
                    >
                      {row.kind.openai ? t("providers.proxy_per_key") : shortProxy(str(item["proxy-url"]))}
                    </span>
                  </TableCell>
                  <TableCell>
                    {row.kind.openai ? (
                      <Switch
                        checked={!item.disabled}
                        disabled={toggle.isPending}
                        onCheckedChange={() => toggle.mutate(row)}
                        aria-label={t(item.disabled ? "providers.enable_aria" : "providers.disable_aria", {
                          name: title,
                        })}
                      />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <RequestSparkline buckets={usageOf(row.kind, item, usage.data)} label={title} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("providers.test_aria", { name: title })}
                      title={t("providers.test_connectivity")}
                      disabled={testingId === rowKey(row)}
                      onClick={() => handleTestItem(row)}
                    >
                      {testingId === rowKey(row) ? <Spinner className="size-3.5" /> : <Activity className="size-3.5" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("providers.edit_aria", { name: title })}
                      onClick={() => setEditing(row)}
                    >
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t("providers.delete_aria", { name: title })}
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => setDeleting(row)}
                    >
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>

      {editing && <EditDialog kind={editing.kind} target={editing.item} onClose={() => setEditing(null)} />}

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("providers.delete_title", { kind: deleting?.kind.label ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting &&
                t("providers.delete_desc", {
                  name: groupTitle(deleting.item),
                })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => deleting && remove.mutate(deleting)}
            >
              {remove.isPending && <Spinner />}
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function ProvidersPage() {
  const { t } = useI18n();
  const { data, isPending, isError, error } = useQuery({
    ...configQuery,
    select: (c) => (c["api-keys"] ?? {}) as Record<string, unknown>,
  });
  const [adding, setAdding] = useState(false);

  // 按 KINDS 的顺序展开，同类型的行自然相邻，类型徽标之外也能一眼看出分组
  const rows: ProviderRow[] = KINDS.flatMap((kind) => list(data?.[kind.endpoint]).map((item) => ({ kind, item })));

  return (
    <>
      <PageHeader
        title={t("providers.title")}
        description={t("providers.desc")}
        actions={
          <Button onClick={() => setAdding(true)} disabled={isPending}>
            <Plus />
            {t("providers.add")}
          </Button>
        }
      />
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          {t("providers.load_failed", { message: errorText(error) })}
        </p>
      ) : (
        <ProvidersList rows={rows} isPending={isPending} />
      )}

      {adding && <EditDialog kind={KINDS[0]} target={null} onClose={() => setAdding(false)} />}
    </>
  );
}
