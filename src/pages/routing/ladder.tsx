import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Ellipsis,
  FileKey,
  GripVertical,
  KeyRound,
  Lock,
  Network,
  RotateCcw,
  SlidersHorizontal,
  Split,
  Unlink,
} from "lucide-react";
import { type DragEvent, Fragment, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n/context";
import {
  activeCooldownSeconds,
  canSplitMember,
  canStepMember,
  canSwapTier,
  type RouteMemberState,
  type RoutePreview,
  type RouteTierState,
  type RoutingBoard,
  type RoutingDraft,
  type RoutingDropTarget,
  type RoutingMember,
  type RoutingStrategy,
  type RoutingTier,
  tierIndexOf,
} from "@/lib/routing";
import { cn } from "@/lib/utils";

export type VisibleRoutingTier = {
  tier: RoutingTier;
  tierIndex: number;
  memberKeys: string[];
};

const MEMBER_STATE_BADGE: Record<Exclude<RouteMemberState, "serving">, string> = {
  cooling: "border-warning/40 bg-warning/10 text-warning",
  blocked: "border-destructive/40 bg-destructive/10 text-destructive",
  disabled: "border-destructive/30 bg-destructive/5 text-destructive",
  excluded: "border-border bg-muted/40 text-muted-foreground",
  ineligible: "border-border bg-muted/20 text-muted-foreground",
  unknown: "border-border text-muted-foreground",
};

const TIER_BORDER_CLASS: Record<RouteTierState, string> = {
  active: "border-primary/40",
  standby: "border-border",
  cooling: "border-warning/40",
  unknown: "border-border",
  skipped: "border-border bg-muted/20",
};

const TIER_HEADER_CLASS: Record<RouteTierState, string> = {
  active: "bg-primary/[0.04]",
  standby: "",
  cooling: "bg-warning/[0.05]",
  unknown: "",
  skipped: "",
};

const TIER_BADGE_CLASS: Record<RouteTierState, string> = {
  active: "border-success/40 bg-success/10 text-success",
  standby: "text-muted-foreground",
  cooling: "border-warning/40 bg-warning/10 text-warning",
  unknown: "text-muted-foreground",
  skipped: "text-muted-foreground",
};

const kindIcon = (kind: RoutingMember["kind"]) =>
  kind === "credential" ? FileKey : kind === "compat" ? Network : KeyRound;

const sameTarget = (left: RoutingDropTarget | null, right: RoutingDropTarget): boolean => {
  if (!left) return false;
  return left.kind === right.kind
    ? left.kind === "tier"
      ? left.tierId === (right as { tierId: string }).tierId
      : left.index === (right as { index: number }).index
    : false;
};

const familyLabel = (family: string): string =>
  family === "openai-compatibility"
    ? "OpenAI Compatible"
    : family.replace(/[_-]+/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

function formatSeconds(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
}

function weightsModified(member: RoutingMember, draftWeights: readonly (number | null)[]): boolean {
  return member.weights.some((slot, index) => (draftWeights[index] ?? null) !== slot.weight);
}

function MemberRow({
  member,
  tiers,
  priorities,
  plannedPriority,
  state,
  share,
  cooldown,
  strategy,
  sessionAffinity,
  weights,
  canUp,
  canDown,
  canSplit,
  dragging,
  armed,
  disabled,
  busy,
  onArmHandle,
  onDisarmHandle,
  onDragStart,
  onDragEnd,
  onStep,
  onMove,
  onSplit,
  onEditWeights,
  onResetCooldown,
  onReleaseSession,
}: {
  member: RoutingMember;
  tiers: readonly RoutingTier[];
  priorities: Record<string, number>;
  plannedPriority: number | undefined;
  state: RouteMemberState | undefined;
  share: number | null;
  cooldown: number;
  strategy: RoutingStrategy;
  sessionAffinity: boolean;
  weights: readonly (number | null)[];
  canUp: boolean;
  canDown: boolean;
  canSplit: boolean;
  dragging: boolean;
  armed: boolean;
  disabled: boolean;
  busy: boolean;
  onArmHandle: () => void;
  onDisarmHandle: () => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  onStep: (direction: "up" | "down") => void;
  onMove: (target: RoutingDropTarget) => void;
  onSplit: (position: "above" | "below") => void;
  onEditWeights: () => void;
  onResetCooldown: () => void;
  onReleaseSession: () => void;
}) {
  const { t } = useI18n();
  // 没有 Key 的兼容提供商仍会调度一次，但没有可编辑的权重
  const hasWeights = member.weights.length > 0;
  const weightSum = weights.reduce<number>((sum, value) => sum + Math.max(0, value ?? 1), 0);
  const weightChanged = weightsModified(member, weights);
  const priorityChanged = !member.locked && plannedPriority !== undefined && plannedPriority !== member.priority;
  const rowModified = priorityChanged || weightChanged;

  const stateLabel =
    state === "cooling" && cooldown > 0 ? t("routing.state_cooling_for", { time: formatSeconds(cooldown) }) : null;
  const KindIcon = kindIcon(member.kind);

  const currentTierIndex = tierIndexOf(tiers, member.key);
  const isAlone = currentTierIndex >= 0 && tiers[currentTierIndex].memberKeys.length === 1;
  const canTop = currentTierIndex > 0 || (currentTierIndex === 0 && !isAlone);
  const canBottom =
    currentTierIndex >= 0 &&
    (currentTierIndex < tiers.length - 1 || (currentTierIndex === tiers.length - 1 && !isAlone));

  const canResetCooldown = member.location.kind === "credential" && Boolean(member.location.authIndex) && cooldown > 0;
  const canReleaseSession = member.location.kind === "credential" && sessionAffinity;
  const otherTiers =
    tiers.length > 1 && tiers.length <= 10
      ? tiers.map((tier, index) => ({ tier, index })).filter(({ index }) => index !== currentTierIndex)
      : [];

  const weightButton = hasWeights ? (
    <Button
      type="button"
      variant={strategy === "weighted-round-robin" || weightChanged ? "outline" : "ghost"}
      size="xs"
      className={cn(
        "shrink-0 gap-1.5 px-2 font-mono text-xs",
        weightChanged
          ? "border-primary/40 bg-primary/5 text-foreground"
          : strategy === "weighted-round-robin"
            ? "text-foreground"
            : "text-muted-foreground opacity-75 hover:opacity-100",
      )}
      aria-label={t("routing.edit_weights_for", { name: member.name })}
      disabled={disabled}
      onClick={onEditWeights}
    >
      <SlidersHorizontal className="size-3.5" />
      <span className="tabular-nums">
        {member.weights.length > 1
          ? t("routing.weight_slots", { count: member.weights.length, sum: weightSum })
          : t("routing.weight_value", { value: weightSum })}
      </span>
    </Button>
  ) : null;

  return (
    <li
      data-member-key={member.key}
      draggable={!disabled && !member.locked && armed}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={cn(
        "group/row flex items-center gap-2.5 px-3.5 py-2.5 transition-colors",
        rowModified && "bg-primary/[0.04]",
        dragging ? "opacity-40" : "hover:bg-muted/30",
        state === "disabled" && "opacity-60",
      )}
    >
      <button
        type="button"
        disabled={disabled || member.locked}
        onPointerDown={onArmHandle}
        onPointerUp={onDisarmHandle}
        onPointerCancel={onDisarmHandle}
        style={{ WebkitUserSelect: "none" }}
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground touch-none select-none transition-colors",
          member.locked
            ? "cursor-not-allowed opacity-40"
            : "cursor-grab hover:bg-muted hover:text-foreground active:cursor-grabbing",
        )}
        title={member.locked ? t("routing.locked_hint") : t("routing.drag_hint")}
        aria-label={member.locked ? t("routing.locked_hint") : `${member.name} · ${t("routing.drag_hint")}`}
      >
        {member.locked ? <Lock className="size-3.5" /> : <GripVertical className="size-4" />}
      </button>

      <KindIcon className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium" title={member.name}>
            {member.name}
          </span>
          <Badge variant="outline" className="hidden shrink-0 text-xs font-normal sm:inline-flex">
            {familyLabel(member.family)}
          </Badge>
          {member.prefix && (
            <Badge variant="outline" className="hidden shrink-0 font-mono text-xs font-normal md:inline-flex">
              {member.prefix}
            </Badge>
          )}
          {member.locked && (
            <Badge variant="secondary" className="hidden shrink-0 text-xs font-normal sm:inline-flex">
              {t("routing.runtime_only")}
            </Badge>
          )}
          {priorityChanged && (
            <Badge variant="outline" className="shrink-0 border-primary/40 font-mono text-xs font-normal text-primary">
              P{member.priority} → P{plannedPriority}
            </Badge>
          )}
        </div>
        {(member.detail || (state && state !== "serving")) && (
          <div className="mt-0.5 flex min-w-0 items-center gap-2">
            {state && state !== "serving" && (
              <span className="shrink-0 text-xs text-muted-foreground sm:hidden">
                {stateLabel ?? t(`routing.state_${state}` as never)}
              </span>
            )}
            {member.detail && (
              <p className="truncate font-mono text-xs text-muted-foreground" title={member.detail}>
                {member.detail}
              </p>
            )}
          </div>
        )}
      </div>

      {/* 状态指示（与 AuthFilesPage 一致） */}
      {state === "serving" ? (
        <span className="hidden shrink-0 items-center gap-1.5 text-xs text-foreground sm:inline-flex">
          <span aria-hidden className="size-2 rounded-full bg-success" />
          {t("routing.state_serving")}
        </span>
      ) : (
        state && (
          <Badge
            variant="outline"
            className={cn("hidden shrink-0 text-xs font-normal sm:inline-flex", MEMBER_STATE_BADGE[state])}
          >
            {stateLabel ?? t(`routing.state_${state}` as never)}
          </Badge>
        )
      )}

      {/* 层内流量占比可视化条 */}
      {strategy !== "fill-first" && share !== null && state === "serving" && (
        <div className="hidden shrink-0 items-center gap-1.5 md:flex" title={`${share}%`}>
          <div aria-hidden className="h-1.5 w-12 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{ width: `${Math.min(100, Math.max(4, share))}%` }}
            />
          </div>
          <span className="w-10 text-right font-mono text-xs tabular-nums text-muted-foreground">{share}%</span>
        </div>
      )}

      {weightButton &&
        (strategy !== "weighted-round-robin" ? (
          <Tooltip>
            <TooltipTrigger render={weightButton} />
            <TooltipContent>{t("routing.weight_tooltip_inactive")}</TooltipContent>
          </Tooltip>
        ) : (
          weightButton
        ))}

      {/* 快捷上下移与焦点保持 */}
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-step="up"
          disabled={!canUp || disabled}
          aria-label={`${member.name} · ${t("routing.move_up")}`}
          title={t("routing.move_up")}
          onClick={() => onStep("up")}
          className="text-muted-foreground opacity-60 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <ArrowUp />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-step="down"
          disabled={!canDown || disabled}
          aria-label={`${member.name} · ${t("routing.move_down")}`}
          title={t("routing.move_down")}
          onClick={() => onStep("down")}
          className="text-muted-foreground opacity-60 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <ArrowDown />
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-member-actions
                disabled={busy}
                className="shrink-0 text-muted-foreground"
                aria-label={t("routing.member_actions", { name: member.name })}
              />
            }
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-52">
            <DropdownMenuItem disabled={!canUp || disabled} onClick={() => onStep("up")}>
              <ArrowUp />
              {t("routing.move_up")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!canDown || disabled} onClick={() => onStep("down")}>
              <ArrowDown />
              {t("routing.move_down")}
            </DropdownMenuItem>
            {canSplit && (
              <>
                <DropdownMenuItem disabled={disabled} onClick={() => onSplit("above")}>
                  <Split />
                  {t("routing.split_above")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={disabled} onClick={() => onSplit("below")}>
                  <Split />
                  {t("routing.split_below")}
                </DropdownMenuItem>
              </>
            )}
            {(canTop || canBottom) && (
              <>
                <DropdownMenuSeparator />
                {canTop && (
                  <DropdownMenuItem disabled={disabled} onClick={() => onMove({ kind: "gap", index: 0 })}>
                    <ArrowUpToLine />
                    {t("routing.move_to_top")}
                  </DropdownMenuItem>
                )}
                {canBottom && (
                  <DropdownMenuItem disabled={disabled} onClick={() => onMove({ kind: "gap", index: tiers.length })}>
                    <ArrowDownToLine />
                    {t("routing.move_to_bottom")}
                  </DropdownMenuItem>
                )}
              </>
            )}
            {otherTiers.length > 0 && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t("routing.move_to_tier_label")}</DropdownMenuLabel>
                  {otherTiers.map(({ tier, index }) => {
                    const first = tier.memberKeys[0];
                    const p = first ? (priorities[first] ?? 0) : 0;
                    return (
                      <DropdownMenuItem
                        key={tier.id}
                        disabled={disabled}
                        onClick={() => onMove({ kind: "tier", tierId: tier.id })}
                      >
                        <span className="font-mono text-xs text-muted-foreground">P{p}</span>
                        <span>{t("routing.move_to_tier_item", { index: index + 1, priority: p })}</span>
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuGroup>
              </>
            )}
            {hasWeights && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={disabled} onClick={onEditWeights}>
                  <SlidersHorizontal />
                  {t("routing.edit_weights")}
                </DropdownMenuItem>
              </>
            )}
            {(canResetCooldown || canReleaseSession) && (
              <>
                <DropdownMenuSeparator />
                {canResetCooldown && (
                  <DropdownMenuItem disabled={busy} onClick={onResetCooldown}>
                    <RotateCcw />
                    {t("routing.reset_cooldown")}
                  </DropdownMenuItem>
                )}
                {canReleaseSession && (
                  <DropdownMenuItem disabled={busy} onClick={onReleaseSession}>
                    <Unlink />
                    {t("routing.release_member_session")}
                  </DropdownMenuItem>
                )}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

export function TierLadder({
  board,
  draft,
  visibleTiers,
  isFiltered,
  priorities,
  preview,
  strategy,
  model,
  nowMs,
  disabled,
  busyMemberKey,
  onMove,
  onStep,
  onSplit,
  onSwapTier,
  onEditWeights,
  onResetCooldown,
  onReleaseSession,
  onResetFilters,
}: {
  board: RoutingBoard;
  draft: RoutingDraft;
  visibleTiers: VisibleRoutingTier[];
  isFiltered: boolean;
  priorities: Record<string, number>;
  preview: RoutePreview;
  strategy: RoutingStrategy;
  model: string | null;
  nowMs: number;
  disabled: boolean;
  busyMemberKey: string | null;
  onMove: (key: string, target: RoutingDropTarget) => void;
  onStep: (key: string, direction: "up" | "down") => void;
  onSplit: (key: string, position: "above" | "below") => void;
  onSwapTier: (tierId: string, direction: "up" | "down") => void;
  onEditWeights: (key: string) => void;
  onResetCooldown: (member: RoutingMember) => void;
  onReleaseSession: (member: RoutingMember) => void;
  onResetFilters: () => void;
}) {
  const { t } = useI18n();
  const [armedKey, setArmedKey] = useState<string | null>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [hover, setHover] = useState<RoutingDropTarget | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const pendingFocusRef = useRef<{ key: string; prefer: "up" | "down" } | null>(null);
  const pointerYRef = useRef<number | null>(null);

  const members = new Map(board.members.map((member) => [member.key, member]));
  const routes = new Map(preview.tiers.map((tier) => [tier.tierId, tier]));
  const tiers = draft.tiers;

  // 键盘或快速按钮移动后保持焦点在被移动成员的对应按钮上
  // biome-ignore lint/correctness/useExhaustiveDependencies: tiers 变化后需在新位置恢复焦点
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;
    pendingFocusRef.current = null;
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-member-key="${CSS.escape(pending.key)}"]`);
      if (!row) return;
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
      const other = pending.prefer === "up" ? "down" : "up";
      const preferredBtn = row.querySelector<HTMLButtonElement>(`button[data-step="${pending.prefer}"]`);
      const fallbackBtn = row.querySelector<HTMLButtonElement>(`button[data-step="${other}"]`);
      const actionsBtn = row.querySelector<HTMLButtonElement>("button[data-member-actions]");
      const target =
        preferredBtn && !preferredBtn.disabled
          ? preferredBtn
          : fallbackBtn && !fallbackBtn.disabled
            ? fallbackBtn
            : actionsBtn;
      target?.focus({ preventScroll: true });
    });
  }, [tiers]);

  // 拖拽期间监听 Esc 取消与视口边缘温和自动滚动
  useEffect(() => {
    if (!dragKey) {
      pointerYRef.current = null;
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDragKey(null);
        setArmedKey(null);
        setHover(null);
      }
    };
    const handleDragOver = (event: globalThis.DragEvent) => {
      pointerYRef.current = event.clientY;
    };
    let rafId = 0;
    const tickScroll = () => {
      const y = pointerYRef.current;
      if (y !== null) {
        const edge = 80;
        if (y < edge) {
          window.scrollBy({ top: -Math.ceil(((edge - y) / edge) * 14) });
        } else if (y > window.innerHeight - edge) {
          window.scrollBy({ top: Math.ceil(((y - (window.innerHeight - edge)) / edge) * 14) });
        }
      }
      rafId = requestAnimationFrame(tickScroll);
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("dragover", handleDragOver);
    rafId = requestAnimationFrame(tickScroll);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("dragover", handleDragOver);
    };
  }, [dragKey]);

  const isValidTarget = (target: RoutingDropTarget): boolean => {
    if (!dragKey) return false;
    const from = tierIndexOf(tiers, dragKey);
    if (from < 0) return false;
    if (target.kind === "tier") return tiers[from].id !== target.tierId;
    // 独占一层时，它前后两个间隙重建的是同一层
    return !(tiers[from].memberKeys.length === 1 && (target.index === from || target.index === from + 1));
  };

  const resultingTierNumber = (gapIndex: number): number => {
    if (!dragKey) return gapIndex + 1;
    const from = tierIndexOf(tiers, dragKey);
    if (from >= 0 && tiers[from].memberKeys.length === 1 && from < gapIndex) {
      return gapIndex;
    }
    return gapIndex + 1;
  };

  const dropHandlers = (target: RoutingDropTarget) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!isValidTarget(target)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setHover((current) => (sameTarget(current, target) ? current : target));
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setHover((current) => (sameTarget(current, target) ? null : current));
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      if (dragKey && isValidTarget(target)) {
        const name = members.get(dragKey)?.name ?? dragKey;
        onMove(dragKey, target);
        setAnnouncement(t("routing.announced_member_moved", { name }));
      }
      setDragKey(null);
      setArmedKey(null);
      setHover(null);
    },
  });

  const endDrag = () => {
    setDragKey(null);
    setArmedKey(null);
    setHover(null);
  };

  const tierStateText = (state: RouteTierState | undefined, hasModel: boolean): string => {
    switch (state) {
      case "active":
        return t("routing.tier_active");
      case "standby":
        return t("routing.tier_standby");
      case "cooling":
        return t("routing.tier_cooling");
      case "unknown":
        return t("routing.tier_unknown");
      default:
        return hasModel ? t("routing.tier_skipped_model") : t("routing.tier_skipped");
    }
  };

  const renderGap = (index: number) => {
    const target: RoutingDropTarget = { kind: "gap", index };
    const valid = isValidTarget(target);
    const hovered = sameTarget(hover, target);
    const draggingActive = Boolean(dragKey && valid);
    return (
      <li
        key={`gap-${index}`}
        aria-hidden
        className={cn("relative transition-[height]", draggingActive ? "h-7" : "h-3")}
      >
        <div
          {...dropHandlers(target)}
          className={cn(
            "absolute inset-x-0 top-1/2 flex -translate-y-1/2 items-center justify-center rounded-md transition-all",
            draggingActive ? "h-6" : "h-2",
            hovered && valid && "border border-dashed border-primary bg-primary/10",
            !hovered && draggingActive && "border border-dashed border-primary/30 bg-primary/[0.03]",
          )}
        >
          {hovered && valid && (
            <span className="px-2 text-xs font-medium text-primary">
              {t("routing.drop_new_tier", { index: resultingTierNumber(index) })}
            </span>
          )}
        </div>
      </li>
    );
  };

  if (tiers.length === 0) {
    return (
      <div className="rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
        {t("routing.empty")}
      </div>
    );
  }

  if (visibleTiers.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed py-12 text-center text-sm text-muted-foreground">
        <p>{t("routing.no_match")}</p>
        {isFiltered && (
          <Button type="button" variant="outline" size="sm" onClick={onResetFilters}>
            {t("routing.reset_filters")}
          </Button>
        )}
      </div>
    );
  }

  return (
    <>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      <ol className="min-w-0" aria-label={t("routing.ladder_label")}>
        {renderGap(visibleTiers[0].tierIndex)}
        {visibleTiers.map(({ tier, tierIndex, memberKeys }, visiblePos) => {
          const route = routes.get(tier.id);
          const target: RoutingDropTarget = { kind: "tier", tierId: tier.id };
          const valid = isValidTarget(target);
          const hovered = sameTarget(hover, target);
          const firstKey = tier.memberKeys[0];
          const priority = firstKey ? (priorities[firstKey] ?? members.get(firstKey)?.priority) : undefined;
          const canTierUp = !disabled && canSwapTier(tiers, tier.id, "up", board.members);
          const canTierDown = !disabled && canSwapTier(tiers, tier.id, "down", board.members);
          const nextGapIndex =
            visiblePos + 1 < visibleTiers.length ? visibleTiers[visiblePos + 1].tierIndex : tierIndex + 1;

          return (
            <Fragment key={tier.id}>
              <li>
                <section
                  {...dropHandlers(target)}
                  aria-label={t("routing.tier_label", { index: tierIndex + 1, count: tier.memberKeys.length })}
                  className={cn(
                    "overflow-hidden rounded-lg border bg-card transition-colors",
                    TIER_BORDER_CLASS[route?.state ?? "standby"],
                    hovered && valid && "border-primary ring-2 ring-primary/40",
                  )}
                >
                  <header
                    className={cn(
                      "flex items-center gap-3 border-b px-3.5 py-2.5",
                      TIER_HEADER_CLASS[route?.state ?? "standby"],
                    )}
                  >
                    <span className="flex h-7 min-w-10 shrink-0 items-center justify-center rounded-md bg-muted px-2 font-mono text-xs font-semibold text-foreground">
                      {priority === undefined ? "P?" : `P${priority}`}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <h3 className="truncate text-sm font-medium">
                        {t("routing.tier_heading", { index: tierIndex + 1 })}
                      </h3>
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {isFiltered && memberKeys.length !== tier.memberKeys.length
                          ? t("routing.tier_count_filtered", {
                              shown: memberKeys.length,
                              total: tier.memberKeys.length,
                            })
                          : t("routing.tier_count", { count: tier.memberKeys.length })}
                      </span>
                      {hovered && valid && (
                        <Badge variant="secondary" className="text-xs font-normal text-primary">
                          {t("routing.drop_join_tier", { index: tierIndex + 1 })}
                        </Badge>
                      )}
                    </div>
                    <Badge
                      variant="outline"
                      className={cn("shrink-0 text-xs font-normal", TIER_BADGE_CLASS[route?.state ?? "standby"])}
                    >
                      {tierStateText(route?.state, Boolean(model))}
                    </Badge>
                    {tiers.length > 1 && (
                      <div className="flex shrink-0 items-center gap-0.5 border-l pl-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={!canTierUp}
                          aria-label={t("routing.tier_move_up", { index: tierIndex + 1 })}
                          title={t("routing.tier_move_up", { index: tierIndex + 1 })}
                          onClick={() => {
                            onSwapTier(tier.id, "up");
                            setAnnouncement(t("routing.announced_tier_swapped", { index: tierIndex + 1 }));
                          }}
                          className="text-muted-foreground"
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={!canTierDown}
                          aria-label={t("routing.tier_move_down", { index: tierIndex + 1 })}
                          title={t("routing.tier_move_down", { index: tierIndex + 1 })}
                          onClick={() => {
                            onSwapTier(tier.id, "down");
                            setAnnouncement(t("routing.announced_tier_swapped", { index: tierIndex + 1 }));
                          }}
                          className="text-muted-foreground"
                        >
                          <ArrowDown />
                        </Button>
                      </div>
                    )}
                  </header>
                  <ul className="divide-y">
                    {memberKeys.map((key) => {
                      const member = members.get(key);
                      if (!member) return null;
                      return (
                        <MemberRow
                          key={key}
                          member={member}
                          tiers={tiers}
                          priorities={priorities}
                          plannedPriority={priorities[key]}
                          state={route?.members.find((item) => item.key === key)?.state}
                          share={route?.members.find((item) => item.key === key)?.share ?? null}
                          cooldown={activeCooldownSeconds(member, model, nowMs, board.receivedAtMs)}
                          strategy={strategy}
                          sessionAffinity={board.settings.sessionAffinity}
                          weights={draft.weights[key] ?? []}
                          canUp={canStepMember(tiers, key, "up")}
                          canDown={canStepMember(tiers, key, "down")}
                          canSplit={canSplitMember(tiers, key)}
                          dragging={dragKey === key}
                          armed={armedKey === key}
                          disabled={disabled || member.locked}
                          busy={busyMemberKey === key}
                          onArmHandle={() => setArmedKey(key)}
                          onDisarmHandle={() => setArmedKey((current) => (current === key ? null : current))}
                          onDragStart={(event) => {
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData("text/plain", key);
                            setDragKey(key);
                          }}
                          onDragEnd={endDrag}
                          onStep={(direction) => {
                            pendingFocusRef.current = { key, prefer: direction };
                            onStep(key, direction);
                            setAnnouncement(t("routing.announced_member_moved", { name: member.name }));
                          }}
                          onMove={(moveTarget) => {
                            onMove(key, moveTarget);
                            setAnnouncement(t("routing.announced_member_moved", { name: member.name }));
                          }}
                          onSplit={(position) => {
                            onSplit(key, position);
                            setAnnouncement(t("routing.announced_member_moved", { name: member.name }));
                          }}
                          onEditWeights={() => onEditWeights(key)}
                          onResetCooldown={() => onResetCooldown(member)}
                          onReleaseSession={() => onReleaseSession(member)}
                        />
                      );
                    })}
                  </ul>
                </section>
              </li>
              {renderGap(nextGapIndex)}
            </Fragment>
          );
        })}
      </ol>
    </>
  );
}
