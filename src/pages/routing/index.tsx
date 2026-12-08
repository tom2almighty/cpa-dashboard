import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { GripVertical, RefreshCw, RotateCcw, Save, Search, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-header";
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
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { UnsavedChangesDialog } from "@/components/unsaved-changes-dialog";
import { useUnsavedChanges } from "@/hooks/use-unsaved-changes";
import { useI18n } from "@/i18n/context";
import { api, CONFIG_KEY, configQuery, errorText } from "@/lib/api";
import { CREDENTIALS_KEY, releaseCredentialSessionAffinity, useCredentials } from "@/lib/credentials";
import {
  applyRoutingPlan,
  assignPriorities,
  boardSignature,
  buildRoutingBoard,
  buildRoutingPlan,
  collectModelOptions,
  draftFromBoard,
  isRoutingConflict,
  moveMember,
  neededChannels,
  neededCredentialModels,
  type RoutingBoard,
  type RoutingDraft,
  type RoutingMember,
  type RoutingModelCatalog,
  type RoutingPlan,
  RoutingPriorityError,
  resolveRoute,
  splitMember,
  stepMember,
  swapTier,
} from "@/lib/routing";
import type { AuthFile } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ReleaseSessionDialog, ReviewDialog, WeightsDialog } from "./dialogs";
import { TierLadder, type VisibleRoutingTier } from "./ladder";
import { PolicyStrip, strategyKey } from "./policy-strip";

type ModelEntry = { id?: string };
const modelIds = (res: { models?: ModelEntry[] }): string[] =>
  (res.models ?? []).flatMap((model) => (model.id ? [model.id] : []));

type PlanResult = { plan: RoutingPlan; error?: undefined } | { plan?: undefined; error: unknown };

const familyLabel = (family: string): string =>
  family === "openai-compatibility"
    ? "OpenAI Compatible"
    : family.replace(/[_-]+/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

function ModelPreviewCombobox({
  value,
  onChange,
  options,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder: string;
}) {
  const { t } = useI18n();
  const [typing, setTyping] = useState(false);

  return (
    <Combobox
      autoHighlight
      items={options}
      filter={(item: string, query: string) => !typing || item.toLowerCase().includes(query.trim().toLowerCase())}
      value={value || null}
      onValueChange={(next) => onChange(typeof next === "string" ? next : "")}
      inputValue={value}
      onInputValueChange={(next, details) => {
        if (!details.isItemPress) setTyping(true);
        onChange(next);
      }}
      onOpenChange={(open) => {
        if (open) setTyping(false);
      }}
    >
      <ComboboxInput
        id="routing-model"
        aria-label={placeholder}
        placeholder={placeholder}
        showClear={Boolean(value)}
        className="w-full sm:w-64"
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
        }}
      />
      <ComboboxContent>
        <ComboboxEmpty>{t("models.combobox_empty")}</ComboboxEmpty>
        <ComboboxList>
          {(item: string) => (
            <ComboboxItem key={item} value={item} className="font-mono text-xs">
              {item}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export function RoutingPage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const config = useQuery(configQuery);
  const credentials = useCredentials();
  const [model, setModel] = useState("");
  const [familyFilter, setFamilyFilter] = useState("");
  const [keyword, setKeyword] = useState("");
  const deferredKeyword = useDeferredValue(keyword);
  const [onlyEligible, setOnlyEligible] = useState(false);
  const [weightsKey, setWeightsKey] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reloadOpen, setReloadOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [busyMemberKey, setBusyMemberKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const board = useMemo<RoutingBoard | null>(
    () =>
      config.data ? buildRoutingBoard(config.data, credentials.files, credentials.dataUpdatedAt || Date.now()) : null,
    [config.data, credentials.files, credentials.dataUpdatedAt],
  );
  const signature = useMemo(() => (board ? boardSignature(board) : ""), [board]);

  // 本地草稿带创建时的配置快照；外部配置变了且本地没有未保存修改时自动跟进
  const [draftState, setDraftState] = useState<{ value: RoutingDraft; signature: string } | null>(null);
  useEffect(() => {
    setDraftState((current) => {
      if (!current || current.signature === signature) return current;
      if (!board) return null;
      try {
        if (buildRoutingPlan(board, current.value).changes.length > 0) return current;
      } catch {
        return current;
      }
      return { value: draftFromBoard(board), signature };
    });
  }, [board, signature]);

  const draft = draftState?.value ?? (board ? draftFromBoard(board) : null);
  const stale = Boolean(draftState && draftState.signature !== signature);

  const planResult = useMemo<PlanResult | null>(() => {
    if (!board || !draft) return null;
    try {
      return { plan: buildRoutingPlan(board, draft) };
    } catch (error) {
      return { error };
    }
  }, [board, draft]);
  const plan = planResult?.plan ?? null;
  const planError = planResult?.error ?? null;
  const dirty = Boolean(plan && plan.changes.length > 0);
  const blocker = useUnsavedChanges(dirty);

  const channels = useMemo(() => (board ? neededChannels(board) : []), [board]);
  const channelQueries = useQueries({
    queries: channels.map((channel) => ({
      queryKey: ["cpa", "model-definitions", channel],
      queryFn: () =>
        api<{ models?: ModelEntry[] }>(`/v8/management/routing/model-definitions/${encodeURIComponent(channel)}`),
      select: modelIds,
      retry: false,
      staleTime: 10 * 60_000,
    })),
  });
  const credentialNames = useMemo(() => (board ? neededCredentialModels(board) : []), [board]);
  const credentialQueries = useQueries({
    queries: credentialNames.map((name) => ({
      queryKey: ["cpa", "credential-models", name],
      queryFn: () =>
        api<{ models?: ModelEntry[] }>(`/v8/management/credentials/models?name=${encodeURIComponent(name)}`),
      select: modelIds,
      retry: false,
      staleTime: 60_000,
    })),
  });

  const catalogLoading =
    channelQueries.some((query) => query.isPending) || credentialQueries.some((query) => query.isPending);

  const catalog = useMemo<RoutingModelCatalog>(() => {
    const channelMap: Record<string, string[] | null> = {};
    channels.forEach((channel, index) => {
      channelMap[channel] = channelQueries[index]?.data ?? null;
    });
    const credentialMap: Record<string, string[] | null> = {};
    credentialNames.forEach((name, index) => {
      credentialMap[name] = credentialQueries[index]?.data ?? null;
    });
    return { channels: channelMap, credentials: credentialMap };
  }, [channels, channelQueries, credentialNames, credentialQueries]);

  const modelOptions = useMemo(() => (board ? collectModelOptions(board, catalog) : []), [board, catalog]);
  const requestedModel = model.trim() || null;
  const preview = useMemo(
    () => (board && draft ? resolveRoute(board, draft, catalog, requestedModel, nowMs) : null),
    [board, draft, catalog, requestedModel, nowMs],
  );

  const families = useMemo(() => {
    if (!board) return [];
    const unique = new Set(board.members.map((member) => member.family));
    return [...unique].sort((left, right) => left.localeCompare(right));
  }, [board]);

  const effectiveOnlyEligible = Boolean(requestedModel) && onlyEligible;
  const normalizedKeyword = deferredKeyword.trim().toLowerCase();
  const isFiltered = Boolean(familyFilter || normalizedKeyword || effectiveOnlyEligible);

  const visibleTiers = useMemo<VisibleRoutingTier[]>(() => {
    if (!board || !draft) return [];
    const memberMap = new Map(board.members.map((member) => [member.key, member]));
    const routeStates = new Map<string, string>();
    for (const tier of preview?.tiers ?? []) {
      for (const item of tier.members) routeStates.set(item.key, item.state);
    }
    const list: VisibleRoutingTier[] = [];
    draft.tiers.forEach((tier, tierIndex) => {
      const memberKeys = tier.memberKeys.filter((key) => {
        const member = memberMap.get(key);
        if (!member) return false;
        if (familyFilter && member.family !== familyFilter) return false;
        if (normalizedKeyword) {
          const hay = `${member.name} ${member.detail} ${member.family} ${member.prefix}`.toLowerCase();
          if (!hay.includes(normalizedKeyword)) return false;
        }
        if (effectiveOnlyEligible) {
          const state = routeStates.get(key);
          if (state === "ineligible" || state === "disabled") return false;
        }
        return true;
      });
      if (memberKeys.length > 0) {
        list.push({ tier, tierIndex, memberKeys });
      }
    });
    return list;
  }, [board, draft, preview, familyFilter, normalizedKeyword, effectiveOnlyEligible]);

  const resetFilters = () => {
    setFamilyFilter("");
    setKeyword("");
    setOnlyEligible(false);
  };

  const save = useMutation({
    mutationFn: ({ board: current, plan: pending }: { board: RoutingBoard; plan: RoutingPlan }) =>
      applyRoutingPlan(current, pending),
    onSuccess: async (result) => {
      setReviewOpen(false);
      if (!result.failed) {
        toast.success(t("routing.saved"));
      } else if (isRoutingConflict(result.failed.error)) {
        toast.error(t("routing.conflict"));
      } else {
        toast.error(t("routing.save_failed", { message: errorText(result.failed.error) }));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CONFIG_KEY }),
        queryClient.invalidateQueries({ queryKey: CREDENTIALS_KEY }),
      ]);
    },
    onError: (error) => {
      setReviewOpen(false);
      toast.error(errorText(error));
    },
    meta: { quiet: true },
  });

  const resetCooldown = useMutation({
    mutationFn: async (member: RoutingMember) => {
      if (member.location.kind !== "credential" || !member.location.authIndex) {
        throw new Error("Missing credential auth_index");
      }
      setBusyMemberKey(member.key);
      return api<{ models?: string[] }>("/v8/management/routing/cooldown/reset", {
        method: "POST",
        body: { auth_index: member.location.authIndex },
      });
    },
    onSuccess: (res, member) => {
      toast.success(
        t("auth_files.cooldown_reset_done", {
          name: member.name,
          models: res.models?.length
            ? t("auth_files.cooldown_reset_models", { models: res.models.join(t("overview.list_separator")) })
            : "",
        }),
      );
      void queryClient.invalidateQueries({ queryKey: CREDENTIALS_KEY });
    },
    onSettled: () => setBusyMemberKey(null),
  });

  const releaseMemberSession = useMutation({
    mutationFn: async (member: RoutingMember) => {
      if (member.location.kind !== "credential") {
        throw new Error("Not a credential member");
      }
      setBusyMemberKey(member.key);
      return releaseCredentialSessionAffinity({
        name: member.location.name,
        auth_index: member.location.authIndex,
      } as AuthFile);
    },
    onSuccess: (res, member) => {
      if (!res.active) {
        toast.info(t("auth_files.session_affinity_inactive"));
      } else if (res.removed === 0) {
        toast.info(t("auth_files.session_affinity_none", { name: member.name }));
      } else {
        toast.success(t("auth_files.session_affinity_released", { name: member.name, count: res.removed }));
      }
      void queryClient.invalidateQueries({ queryKey: CREDENTIALS_KEY });
    },
    onSettled: () => setBusyMemberKey(null),
  });

  const refetch = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: CONFIG_KEY }),
      queryClient.invalidateQueries({ queryKey: CREDENTIALS_KEY }),
    ]);
  };

  const resetDraft = () => {
    if (!board) return;
    setDraftState({ value: draftFromBoard(board), signature });
  };

  const requestReload = () => {
    if (dirty) {
      setReloadOpen(true);
      return;
    }
    void refetch();
  };

  const confirmReload = async () => {
    setReloadOpen(false);
    setDraftState(null);
    await refetch();
  };

  const updateDraft = (next: RoutingDraft) => {
    setDraftState({ value: next, signature: draftState?.signature ?? signature });
  };

  const weightsMember =
    board && weightsKey ? (board.members.find((member) => member.key === weightsKey) ?? null) : null;

  const header = (
    <PageHeader
      title={t("routing.title")}
      description={
        board && draft
          ? t("routing.summary_desc", { tiers: draft.tiers.length, members: board.members.length })
          : t("routing.desc")
      }
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={requestReload}
          disabled={config.isFetching || credentials.isFetching}
        >
          <RefreshCw className={cn(config.isFetching || credentials.isFetching ? "animate-spin" : undefined)} />
          {t("common.refresh")}
        </Button>
      }
    />
  );

  if (config.isPending || credentials.isPending) {
    return (
      <>
        {header}
        <Skeleton className="h-72 w-full" />
      </>
    );
  }

  const loadError = config.error ?? credentials.error;
  if (loadError || !board || !draft) {
    return (
      <>
        {header}
        <p role="alert" className="text-sm text-destructive">
          {t("routing.load_failed", { message: errorText(loadError) })}
        </p>
      </>
    );
  }

  // 梯队标题显示的是这次排列对应的完整优先级，不只是有变化的那些
  let levels: Record<string, number> = {};
  try {
    levels = assignPriorities(draft.tiers, board.members);
  } catch {
    levels = {};
  }

  const activeTier = preview?.tiers.findIndex((tier) => tier.state === "active") ?? -1;
  const activeTierFirstKey = activeTier >= 0 ? draft.tiers[activeTier]?.memberKeys[0] : undefined;
  const activePriority = activeTierFirstKey ? (levels[activeTierFirstKey] ?? 0) : 0;
  const activeMembers =
    activeTier >= 0
      ? (preview?.tiers[activeTier]?.members
          .filter((member) => member.state === "serving")
          .map((member) => board.members.find((item) => item.key === member.key)?.name ?? member.key) ?? [])
      : [];
  const activeSummary =
    activeMembers.length > 3
      ? `${activeMembers.slice(0, 3).join(", ")} ${t("routing.preview_more_members", {
          count: activeMembers.length - 3,
        })}`
      : activeMembers.join(", ");
  const previewText = !preview
    ? ""
    : activeTier >= 0
      ? t("routing.preview_hits_summary", {
          tier: activeTier + 1,
          priority: activePriority,
          members: activeSummary,
        })
      : requestedModel
        ? t("routing.preview_miss_model", { model: requestedModel })
        : t("routing.preview_miss");

  return (
    <>
      {header}

      <PolicyStrip
        settings={draft.settings}
        originalSettings={board.settings}
        disabled={save.isPending}
        onChange={(settings) => updateDraft({ ...draft, settings })}
        onOpenReleaseSession={() => setReleaseOpen(true)}
      />

      {/* 吸顶工作区工具栏：与 ConfigPage 一致的吸顶栏与头部式保存/放弃操作 */}
      <div className="sticky top-12 z-10 -mx-4 mb-5 border-b bg-background/95 px-4 py-2.5 backdrop-blur md:top-0 md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <ModelPreviewCombobox
              value={model}
              onChange={setModel}
              options={modelOptions}
              placeholder={t("routing.model_placeholder")}
            />
            {families.length > 1 && (
              <Select
                items={[
                  { value: "", label: t("routing.filter_family") },
                  ...families.map((family) => ({ value: family, label: familyLabel(family) })),
                ]}
                value={familyFilter}
                onValueChange={(value) => setFamilyFilter(value ?? "")}
              >
                <SelectTrigger className="w-36" aria-label={t("routing.filter_family_label")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t("routing.filter_family")}</SelectItem>
                  {families.map((family) => (
                    <SelectItem key={family} value={family}>
                      {familyLabel(family)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder={t("routing.search_placeholder")}
                aria-label={t("routing.search_label")}
                className="w-44 pl-8 pr-8 text-xs sm:w-52"
              />
              {keyword && (
                <button
                  type="button"
                  onClick={() => setKeyword("")}
                  aria-label={t("common.clear_search")}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            {requestedModel && (
              <Button
                type="button"
                variant={onlyEligible ? "secondary" : "outline"}
                size="sm"
                className="h-8 text-xs"
                aria-pressed={onlyEligible}
                onClick={() => setOnlyEligible((value) => !value)}
              >
                {t("routing.only_eligible")}
              </Button>
            )}
            {isFiltered && (
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={resetFilters}>
                {t("routing.reset_filters")}
              </Button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {dirty && plan ? (
              <>
                <Badge variant="secondary" className="px-2 py-0.5 text-xs font-normal tabular-nums">
                  {t("routing.unsaved", { count: plan.changes.length })}
                </Badge>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={resetDraft}
                  disabled={save.isPending}
                  className="h-8 text-xs"
                >
                  <RotateCcw className="size-3.5" />
                  {t("routing.discard")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setReviewOpen(true)}
                  disabled={save.isPending || Boolean(planError)}
                  className="h-8 text-xs"
                >
                  <Save className="size-3.5" />
                  {t("routing.review")}
                </Button>
              </>
            ) : (
              catalogLoading && (
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Spinner className="size-3.5" />
                  {t("routing.loading_catalog")}
                </span>
              )
            )}
          </div>
        </div>

        {/* 路由裁决摘要行 */}
        <div className="mt-2 flex items-center justify-between gap-3 border-t border-border/60 pt-2">
          <div className="flex min-w-0 items-center gap-2" title={activeMembers.join(", ") || undefined}>
            <span
              aria-hidden
              className={cn("size-2 shrink-0 rounded-full", preview?.hasActive ? "bg-success" : "bg-warning")}
            />
            <p className={cn("truncate text-xs text-muted-foreground", !preview?.hasActive && "text-warning")}>
              {previewText}
            </p>
            {activeTier >= 0 && (
              <Badge variant="secondary" className="hidden shrink-0 text-xs font-normal sm:inline-flex">
                {t(`routing.strategy_${strategyKey(draft.settings.strategy)}` as never)}
              </Badge>
            )}
          </div>
          <span className="hidden shrink-0 items-center gap-1.5 text-xs text-muted-foreground xl:inline-flex">
            <GripVertical className="size-3.5" aria-hidden />
            {t("routing.drag_hint")}
          </span>
        </div>
      </div>

      {stale && dirty && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-xs">
          <span className="min-w-0 flex-1">{t("routing.stale_notice")}</span>
          <Button type="button" variant="outline" size="xs" onClick={requestReload}>
            {t("routing.reload")}
          </Button>
        </div>
      )}

      {planError && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {planError instanceof RoutingPriorityError ? t("routing.priority_error") : errorText(planError)}
        </div>
      )}

      <section className="min-w-0" aria-label={t("routing.ladder_label")}>
        <TierLadder
          board={board}
          draft={draft}
          visibleTiers={visibleTiers}
          isFiltered={isFiltered}
          priorities={levels}
          preview={preview ?? { tiers: [], hasActive: false }}
          strategy={draft.settings.strategy}
          model={requestedModel}
          nowMs={nowMs}
          disabled={save.isPending}
          busyMemberKey={busyMemberKey}
          onMove={(key, target) => updateDraft({ ...draft, tiers: moveMember(draft.tiers, key, target) })}
          onStep={(key, direction) => updateDraft({ ...draft, tiers: stepMember(draft.tiers, key, direction) })}
          onSplit={(key, position) => updateDraft({ ...draft, tiers: splitMember(draft.tiers, key, position) })}
          onSwapTier={(tierId, direction) => updateDraft({ ...draft, tiers: swapTier(draft.tiers, tierId, direction) })}
          onEditWeights={(key) => setWeightsKey(key)}
          onResetCooldown={(member) => resetCooldown.mutate(member)}
          onReleaseSession={(member) => releaseMemberSession.mutate(member)}
          onResetFilters={resetFilters}
        />
      </section>

      {weightsMember && (
        <WeightsDialog
          member={weightsMember}
          initial={draft.weights[weightsMember.key] ?? []}
          strategy={draft.settings.strategy}
          onClose={() => setWeightsKey(null)}
          onSave={(weights) => {
            updateDraft({ ...draft, weights: { ...draft.weights, [weightsMember.key]: weights } });
            setWeightsKey(null);
          }}
        />
      )}

      {reviewOpen && plan && (
        <ReviewDialog
          board={board}
          plan={plan}
          pending={save.isPending}
          onClose={() => setReviewOpen(false)}
          onConfirm={() => save.mutate({ board, plan })}
        />
      )}

      <ReleaseSessionDialog open={releaseOpen} onOpenChange={setReleaseOpen} />

      <AlertDialog open={reloadOpen} onOpenChange={setReloadOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("routing.reload_title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("routing.reload_desc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.keep_editing")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void confirmReload()}>
              {t("routing.reload")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}
