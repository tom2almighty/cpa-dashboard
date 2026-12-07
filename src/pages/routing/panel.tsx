import { useMutation } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { ArrowLeftRight, ListOrdered, Scale, Unlink } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n/context";
import { releaseSessionAffinityById } from "@/lib/credentials";
import {
  clampWeight,
  ROUTING_STRATEGIES,
  ROUTING_WEIGHT_MAX,
  type RoutingBoard,
  type RoutingMember,
  type RoutingPlan,
  type RoutingSettings,
  type RoutingStrategy,
} from "@/lib/routing";
import { cn } from "@/lib/utils";

const strategyKey = (strategy: RoutingStrategy) => strategy.replace(/-/g, "_");

const STRATEGY_ICONS: Record<RoutingStrategy, typeof ArrowLeftRight> = {
  "round-robin": ArrowLeftRight,
  "weighted-round-robin": Scale,
  "fill-first": ListOrdered,
};

export function PolicyPanel({
  settings,
  disabled,
  onChange,
}: {
  settings: RoutingSettings;
  disabled: boolean;
  onChange: (next: RoutingSettings) => void;
}) {
  const { t } = useI18n();
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const update = (patch: Partial<RoutingSettings>) => onChange({ ...settings, ...patch });

  const releaseSession = useMutation({
    mutationFn: (id: string) => releaseSessionAffinityById(id),
    onSuccess: (res) => {
      if (!res.active) {
        toast.info(t("routing.release_session_inactive"));
      } else if (res.removed === 0) {
        toast.info(t("routing.release_session_none", { id: res.session_id ?? sessionId.trim() }));
      } else {
        toast.success(
          t("routing.release_session_done", { id: res.session_id ?? sessionId.trim(), count: res.removed }),
        );
      }
      setSessionId("");
      setReleaseOpen(false);
    },
  });

  const submitRelease = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = sessionId.trim();
    if (trimmed && !releaseSession.isPending) releaseSession.mutate(trimmed);
  };

  const readCount = (value: string): number => {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return 0;
    return Math.min(1000, Math.max(0, parsed));
  };

  return (
    <aside
      className="space-y-5 self-start rounded-xl bg-card p-4 ring-1 ring-foreground/10 lg:sticky lg:top-6"
      aria-label={t("routing.policy_title")}
    >
      <div>
        <h2 className="text-sm font-medium">{t("routing.policy_title")}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t("routing.policy_desc")}</p>
      </div>

      <section className="space-y-2 border-t pt-4">
        <h3 className="text-xs font-medium text-muted-foreground">{t("routing.strategy_label")}</h3>
        <ToggleGroup
          orientation="vertical"
          value={[settings.strategy]}
          onValueChange={(value) => {
            const next = value[0] as RoutingStrategy | undefined;
            if (next && ROUTING_STRATEGIES.includes(next)) update({ strategy: next });
          }}
          disabled={disabled}
          className="w-full"
          spacing={2}
        >
          {ROUTING_STRATEGIES.map((strategy) => {
            const Icon = STRATEGY_ICONS[strategy];
            return (
              <ToggleGroupItem
                key={strategy}
                value={strategy}
                className={cn(
                  "h-auto w-full min-w-0 shrink items-start justify-start gap-2.5 whitespace-normal rounded-lg border border-transparent px-2.5 py-2.5 text-left hover:bg-muted/50",
                  "aria-pressed:border-border aria-pressed:bg-muted/60 aria-pressed:text-foreground",
                )}
              >
                <Icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-xs font-medium">{t(`routing.strategy_${strategyKey(strategy)}` as never)}</span>
                  <span className="text-[11px] leading-relaxed font-normal text-muted-foreground">
                    {t(`routing.strategy_${strategyKey(strategy)}_desc` as never)}
                  </span>
                </span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      </section>

      <section className="space-y-2.5 border-t pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-xs font-medium">{t("routing.session_affinity")}</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              {t("routing.session_affinity_desc")}
            </p>
          </div>
          <Switch
            checked={settings.sessionAffinity}
            disabled={disabled}
            aria-label={t("routing.session_affinity")}
            onCheckedChange={(checked) => update({ sessionAffinity: checked })}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="gap-1.5"
          disabled={disabled}
          onClick={() => setReleaseOpen(true)}
        >
          <Unlink className="size-3" />
          {t("routing.release_session")}
        </Button>
      </section>

      <Dialog open={releaseOpen} onOpenChange={(open) => !releaseSession.isPending && setReleaseOpen(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("routing.release_session_title")}</DialogTitle>
            <DialogDescription>{t("routing.release_session_desc")}</DialogDescription>
          </DialogHeader>
          <form id="release-session-form" onSubmit={submitRelease} className="grid gap-2">
            <Label htmlFor="routing-release-session-id">{t("routing.release_session_label")}</Label>
            <Input
              id="routing-release-session-id"
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
              placeholder={t("routing.release_session_placeholder")}
              disabled={releaseSession.isPending}
              className="font-mono text-xs"
            />
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReleaseOpen(false)} disabled={releaseSession.isPending}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" form="release-session-form" disabled={!sessionId.trim() || releaseSession.isPending}>
              {releaseSession.isPending && <Spinner />}
              {t("routing.release_session_confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <section className="space-y-3 border-t pt-4">
        <h3 className="text-xs font-medium text-muted-foreground">{t("routing.retry_label")}</h3>
        <label htmlFor="routing-request-retry" className="flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-xs">{t("routing.request_retry")}</span>
            <span className="block text-[11px] leading-relaxed text-muted-foreground">
              {t("routing.request_retry_desc")}
            </span>
          </span>
          <Input
            id="routing-request-retry"
            type="number"
            min={0}
            max={100}
            value={settings.requestRetry}
            disabled={disabled}
            aria-label={t("routing.request_retry")}
            onChange={(event) => update({ requestRetry: Math.min(100, readCount(event.target.value)) })}
            className="h-8 w-16 shrink-0 text-right text-xs tabular-nums"
          />
        </label>
        <label htmlFor="routing-max-retry-credentials" className="flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-xs">{t("routing.max_retry_credentials")}</span>
            <span className="block text-[11px] leading-relaxed text-muted-foreground">
              {t("routing.max_retry_credentials_desc")}
            </span>
          </span>
          <Input
            id="routing-max-retry-credentials"
            type="number"
            min={0}
            max={1000}
            value={settings.maxRetryCredentials}
            disabled={disabled}
            aria-label={t("routing.max_retry_credentials")}
            onChange={(event) => update({ maxRetryCredentials: readCount(event.target.value) })}
            className="h-8 w-16 shrink-0 text-right text-xs tabular-nums"
          />
        </label>
      </section>
    </aside>
  );
}

export function WeightsDialog({
  member,
  initial,
  onClose,
  onSave,
}: {
  member: RoutingMember;
  initial: readonly (number | null)[];
  onClose: () => void;
  onSave: (weights: (number | null)[]) => void;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState<string[]>(() => initial.map((value) => (value === null ? "" : String(value))));
  const parsed = values.map((value) => (value.trim() === "" ? null : Number(value)));
  const invalid = parsed.some(
    (value) => value !== null && (!Number.isInteger(value) || value < 0 || value > ROUTING_WEIGHT_MAX),
  );
  const changed = values.some(
    (value, index) => (value.trim() === "" ? null : Number(value)) !== (initial[index] ?? null),
  );

  const submit = () => {
    if (invalid) return;
    onSave(values.map((value) => (value.trim() === "" ? null : clampWeight(Number(value)))));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("routing.weights_title", { name: member.name })}</DialogTitle>
          <DialogDescription>{t("routing.weights_desc")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-1">
          {member.weights.map((slot, index) => (
            <label key={slot.index} htmlFor={`routing-weight-${slot.index}`} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={slot.label}>
                {slot.label || t("routing.weight_slot", { index: index + 1 })}
              </span>
              <Input
                id={`routing-weight-${slot.index}`}
                type="number"
                min={0}
                max={ROUTING_WEIGHT_MAX}
                inputMode="numeric"
                value={values[index] ?? ""}
                placeholder="1"
                aria-label={t("routing.weight_slot", { index: index + 1 })}
                onChange={(event) =>
                  setValues((current) =>
                    current.map((value, position) => (position === index ? event.target.value : value)),
                  )
                }
                className="h-7 w-24 shrink-0 text-right text-xs tabular-nums"
              />
            </label>
          ))}
          {invalid && <p className="text-xs text-destructive">{t("routing.weight_invalid")}</p>}
          <p className="text-[10px] text-muted-foreground">{t("routing.weights_hint")}</p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button disabled={invalid || !changed} onClick={submit}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function settingValue(
  t: TFunction,
  field: keyof RoutingSettings,
  value: RoutingSettings[keyof RoutingSettings],
): string {
  if (field === "strategy") return t(`routing.strategy_${strategyKey(value as RoutingStrategy)}` as never);
  if (field === "sessionAffinity") return value ? t("common.enabled") : t("routing.disabled");
  return String(value);
}

const SETTING_LABEL: Record<keyof RoutingSettings, string> = {
  strategy: "routing.strategy_label",
  sessionAffinity: "routing.session_affinity",
  requestRetry: "routing.request_retry",
  maxRetryCredentials: "routing.max_retry_credentials",
};

export function ReviewDialog({
  board,
  plan,
  pending,
  onClose,
  onConfirm,
}: {
  board: RoutingBoard;
  plan: RoutingPlan;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const names = new Map(board.members.map((member) => [member.key, member]));

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("routing.review_title")}</DialogTitle>
          <DialogDescription>{t("routing.review_desc", { count: plan.changes.length })}</DialogDescription>
        </DialogHeader>
        <ul className="max-h-80 space-y-1.5 overflow-y-auto rounded-md border bg-muted/20 p-2.5 text-xs">
          {plan.changes.map((change) => {
            if (change.kind === "setting") {
              return (
                <li key={`s-${change.field}`} className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">{t(SETTING_LABEL[change.field] as never)}</span>
                  <span className="font-mono tabular-nums">
                    {settingValue(t, change.field, change.from)} → {settingValue(t, change.field, change.to)}
                  </span>
                </li>
              );
            }
            const member = names.get(change.memberKey);
            if (!member) return null;
            if (change.kind === "priority") {
              return (
                <li key={`p-${change.memberKey}`} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate">{member.name}</span>
                  <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                    P{change.from} → P{change.to}
                  </span>
                </li>
              );
            }
            const slot = member.weights[change.index];
            return (
              <li key={`w-${change.memberKey}-${change.index}`} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate">
                  {member.name}
                  {member.weights.length > 1 && (
                    <span className="text-muted-foreground"> · {slot?.label || `#${change.index + 1}`}</span>
                  )}
                </span>
                <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                  {change.from ?? 1} → {change.to ?? 1}
                </span>
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t("common.cancel")}
          </Button>
          <Button onClick={onConfirm} disabled={pending || plan.changes.length === 0}>
            {pending ? t("routing.saving") : t("routing.confirm_save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
