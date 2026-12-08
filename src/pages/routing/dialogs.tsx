import { useMutation } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { RotateCcw } from "lucide-react";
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
import { useI18n } from "@/i18n/context";
import { releaseSessionAffinityById } from "@/lib/credentials";
import {
  clampWeight,
  ROUTING_WEIGHT_MAX,
  type RoutingBoard,
  type RoutingMember,
  type RoutingPlan,
  type RoutingSettings,
  type RoutingStrategy,
} from "@/lib/routing";
import { strategyKey } from "./policy-strip";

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

export function ReleaseSessionDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  const [sessionId, setSessionId] = useState("");

  const releaseSession = useMutation({
    mutationFn: (id: string) => releaseSessionAffinityById(id),
    onSuccess: (res) => {
      const target = res.session_id ?? sessionId.trim();
      if (!res.active) {
        toast.info(t("routing.release_session_inactive"));
      } else if (res.removed === 0) {
        toast.info(t("routing.release_session_none", { id: target }));
      } else {
        toast.success(t("routing.release_session_done", { id: target, count: res.removed }));
      }
      setSessionId("");
      onOpenChange(false);
    },
  });

  const handleOpenChange = (next: boolean) => {
    if (releaseSession.isPending) return;
    if (!next) setSessionId("");
    onOpenChange(next);
  };

  const submitRelease = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = sessionId.trim();
    if (trimmed && !releaseSession.isPending) releaseSession.mutate(trimmed);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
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
            autoFocus
          />
        </form>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={releaseSession.isPending}
          >
            {t("common.cancel")}
          </Button>
          <Button type="submit" form="release-session-form" disabled={!sessionId.trim() || releaseSession.isPending}>
            {releaseSession.isPending && <Spinner />}
            {t("routing.release_session_confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function WeightsDialog({
  member,
  initial,
  strategy,
  onClose,
  onSave,
}: {
  member: RoutingMember;
  initial: readonly (number | null)[];
  strategy: RoutingStrategy;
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
  const hasCustom = values.some((value) => value.trim() !== "");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (invalid || !changed) return;
    onSave(values.map((value) => (value.trim() === "" ? null : clampWeight(Number(value)))));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("routing.weights_title", { name: member.name })}</DialogTitle>
          <DialogDescription>{t("routing.weights_desc")}</DialogDescription>
        </DialogHeader>
        <form id="routing-weights-form" onSubmit={submit} className="space-y-3 py-1">
          {strategy !== "weighted-round-robin" && (
            <p className="rounded-md border bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
              {t("routing.weights_inactive_hint", {
                strategy: t(`routing.strategy_${strategyKey(strategy)}` as never),
              })}
            </p>
          )}
          <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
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
                  className="h-8 w-24 shrink-0 text-right font-mono text-xs tabular-nums"
                />
              </label>
            ))}
          </div>
          {invalid && <p className="text-xs text-destructive">{t("routing.weight_invalid")}</p>}
          <p className="text-xs text-muted-foreground">{t("routing.weights_hint")}</p>
        </form>
        <DialogFooter className="flex-row items-center justify-between sm:justify-between">
          <div>
            {hasCustom && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setValues(values.map(() => ""))}>
                <RotateCcw className="size-3.5" />
                {t("routing.reset_weights")}
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" form="routing-weights-form" disabled={invalid || !changed}>
              {t("common.save")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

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

  const settingChanges = plan.changes.filter((change) => change.kind === "setting");
  const priorityChanges = plan.changes.filter((change) => change.kind === "priority");
  const weightChanges = plan.changes.filter((change) => change.kind === "weight");

  return (
    <Dialog open onOpenChange={(open) => !pending && !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("routing.review_title")}</DialogTitle>
          <DialogDescription>{t("routing.review_desc", { count: plan.changes.length })}</DialogDescription>
        </DialogHeader>
        <div className="max-h-80 space-y-3 overflow-y-auto rounded-lg border bg-muted/20 p-3 text-xs">
          {settingChanges.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="font-medium text-muted-foreground">{t("routing.review_group_settings")}</h3>
              <ul className="space-y-1">
                {settingChanges.map((change) => (
                  <li key={`s-${change.field}`} className="flex items-center justify-between gap-3">
                    <span>{t(SETTING_LABEL[change.field] as never)}</span>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {settingValue(t, change.field, change.from)} →{" "}
                      <span className="text-foreground">{settingValue(t, change.field, change.to)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {priorityChanges.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="font-medium text-muted-foreground">{t("routing.review_group_priorities")}</h3>
              <ul className="space-y-1">
                {priorityChanges.map((change) => {
                  const member = names.get(change.memberKey);
                  if (!member) return null;
                  return (
                    <li key={`p-${change.memberKey}`} className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate">{member.name}</span>
                      <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                        P{change.from} → <span className="text-foreground">P{change.to}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {weightChanges.length > 0 && (
            <section className="space-y-1.5">
              <h3 className="font-medium text-muted-foreground">{t("routing.review_group_weights")}</h3>
              <ul className="space-y-1">
                {weightChanges.map((change) => {
                  const member = names.get(change.memberKey);
                  if (!member) return null;
                  const slot = member.weights[change.index];
                  return (
                    <li
                      key={`w-${change.memberKey}-${change.index}`}
                      className="flex items-center justify-between gap-3"
                    >
                      <span className="min-w-0 truncate">
                        {member.name}
                        {member.weights.length > 1 && (
                          <span className="text-muted-foreground"> · {slot?.label || `#${change.index + 1}`}</span>
                        )}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                        {change.from ?? 1} → <span className="text-foreground">{change.to ?? 1}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t("common.cancel")}
          </Button>
          <Button type="button" onClick={onConfirm} disabled={pending || plan.changes.length === 0}>
            {pending && <Spinner />}
            {pending ? t("routing.saving") : t("routing.confirm_save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
