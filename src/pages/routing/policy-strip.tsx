import { ArrowLeftRight, ListOrdered, Scale, Unlink } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/i18n/context";
import { ROUTING_STRATEGIES, type RoutingSettings, type RoutingStrategy } from "@/lib/routing";
import { cn } from "@/lib/utils";

export const strategyKey = (strategy: RoutingStrategy) => strategy.replace(/-/g, "_");

const STRATEGY_ICONS: Record<RoutingStrategy, typeof ArrowLeftRight> = {
  "round-robin": ArrowLeftRight,
  "weighted-round-robin": Scale,
  "fill-first": ListOrdered,
};

function ModifiedTag({ label }: { label: string }) {
  return (
    <Badge variant="outline" className="h-4.5 border-primary/30 px-1.5 text-xs font-normal text-primary">
      {label}
    </Badge>
  );
}

export function PolicyStrip({
  settings,
  originalSettings,
  disabled,
  onChange,
  onOpenReleaseSession,
}: {
  settings: RoutingSettings;
  originalSettings: RoutingSettings;
  disabled: boolean;
  onChange: (next: RoutingSettings) => void;
  onOpenReleaseSession: () => void;
}) {
  const { t } = useI18n();
  const update = (patch: Partial<RoutingSettings>) => onChange({ ...settings, ...patch });

  const readCount = (value: string): number => {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return 0;
    return Math.min(1000, Math.max(0, parsed));
  };

  const strategyChanged = settings.strategy !== originalSettings.strategy;
  const affinityChanged = settings.sessionAffinity !== originalSettings.sessionAffinity;
  const retryChanged =
    settings.requestRetry !== originalSettings.requestRetry ||
    settings.maxRetryCredentials !== originalSettings.maxRetryCredentials;

  return (
    <section
      aria-label={t("routing.policy_title")}
      className="grid grid-cols-1 divide-y border-y lg:grid-cols-12 lg:divide-x lg:divide-y-0"
    >
      {/* Col 1: 层内调度策略 */}
      <div
        className={cn(
          "flex flex-col justify-between gap-2.5 py-4 transition-colors lg:col-span-5 lg:pr-6",
          strategyChanged && "bg-primary/5 px-3 lg:px-4",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-medium text-muted-foreground">{t("routing.strategy_label")}</h2>
            {strategyChanged && <ModifiedTag label={t("routing.modified")} />}
          </div>
          <span className="hidden text-xs text-muted-foreground sm:inline">{t("routing.policy_title")}</span>
        </div>

        <ToggleGroup
          value={[settings.strategy]}
          onValueChange={(value) => {
            const next = value[0] as RoutingStrategy | undefined;
            if (next && ROUTING_STRATEGIES.includes(next)) update({ strategy: next });
          }}
          disabled={disabled}
          spacing={1}
          className="grid w-full grid-cols-1 rounded-lg bg-muted p-[3px] sm:grid-cols-3"
        >
          {ROUTING_STRATEGIES.map((strategy) => {
            const Icon = STRATEGY_ICONS[strategy];
            return (
              <ToggleGroupItem
                key={strategy}
                value={strategy}
                className={cn(
                  "h-8 w-full min-w-0 justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground",
                  "aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs dark:aria-pressed:bg-input/40",
                )}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{t(`routing.strategy_${strategyKey(strategy)}` as never)}</span>
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {t(`routing.strategy_${strategyKey(settings.strategy)}_desc` as never)}
        </p>
      </div>

      {/* Col 2: 会话绑定与释放 */}
      <div
        className={cn(
          "flex flex-col justify-between gap-2.5 py-4 transition-colors lg:col-span-4 lg:px-6",
          affinityChanged && "bg-primary/5 px-3 lg:px-6",
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-medium text-muted-foreground">{t("routing.session_affinity")}</h2>
              {affinityChanged && <ModifiedTag label={t("routing.modified")} />}
            </div>
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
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
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="gap-1.5"
            disabled={disabled}
            onClick={onOpenReleaseSession}
          >
            <Unlink className="size-3" />
            {t("routing.release_session")}
          </Button>
        </div>
      </div>

      {/* Col 3: 重试上限与配置入口 */}
      <div
        className={cn(
          "flex flex-col justify-between gap-2.5 py-4 transition-colors lg:col-span-3 lg:pl-6",
          retryChanged && "bg-primary/5 px-3 lg:px-4",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-medium text-muted-foreground">{t("routing.retry_label")}</h2>
            {retryChanged && <ModifiedTag label={t("routing.modified")} />}
          </div>
          <Link to="/config" className="text-xs text-muted-foreground hover:text-foreground hover:underline">
            {t("routing.more_config")}
          </Link>
        </div>

        <div className="space-y-2">
          <label htmlFor="routing-request-retry" className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-xs font-medium">{t("routing.request_retry")}</span>
              <span className="block text-xs text-muted-foreground">{t("routing.request_retry_desc")}</span>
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
              className="h-7 w-16 shrink-0 text-right font-mono text-xs tabular-nums"
            />
          </label>
          <label htmlFor="routing-max-retry-credentials" className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-xs font-medium">{t("routing.max_retry_credentials")}</span>
              <span className="block text-xs text-muted-foreground">{t("routing.max_retry_credentials_desc")}</span>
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
              className="h-7 w-16 shrink-0 text-right font-mono text-xs tabular-nums"
            />
          </label>
        </div>
      </div>
    </section>
  );
}
