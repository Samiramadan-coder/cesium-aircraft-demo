"use client";

import { useState } from "react";
import { Bell, LoaderCircle, Mail, MessageSquare, Settings2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "@/lib/utils";
import { updateTrackingSettings } from "@/lib/actions/zones";
import {
  LANDING_LIMITS,
  createTrackingSettingsSchema,
  type LandingLimit,
  type TrackingSettingsValues,
} from "@/lib/validations/tracking-settings";
import { LabeledField, fieldA11yProps } from "@/components/form/labeled-field";
import type { FieldError, UseFormRegister } from "react-hook-form";
import {
  applyServerErrors,
  controlClassName,
} from "@/components/form/form-controls";
import { Button } from "@/components/ui/button";
import { usePermission } from "@/components/auth/permissions-provider";
import { Input } from "@/components/ui/input";
import { ErrorNotice, Notice } from "@/components/common/feedback";
import { ALERT_CHANNELS, type AlertChannel } from "@/types/alerts";
import type { TrackingSettings as Settings } from "@/types/tracking";

const LANDING_FIELDS = Object.keys(LANDING_LIMITS) as LandingLimit[];

const FIELDS = [
  "signalLossTimeoutSec",
  "flightDetectionSpeedKt",
  "alertRecipients",
  ...LANDING_FIELDS,
] as const;

const UNIT_KEYS = {
  seconds: "secondsUnit",
  knots: "knotsUnit",
  meters: "metersUnit",
} as const;

const CHANNEL_ICONS: Record<AlertChannel, typeof Bell> = {
  operations: Bell,
  sms: MessageSquare,
  email: Mail,
};

const toValues = (settings: Settings): TrackingSettingsValues => ({
  signalLossTimeoutSec: settings.signalLossTimeoutSec,
  flightDetectionSpeedKt: settings.flightDetectionSpeedKt,
  alertRecipients: settings.alertRecipients,
  touchAndGoMaxGroundSec: settings.touchAndGoMaxGroundSec,
  touchAndGoMinSpeedKt: settings.touchAndGoMinSpeedKt,
  stopSpeedKt: settings.stopSpeedKt,
  stopAndGoMaxSec: settings.stopAndGoMaxSec,
  runwayHalfWidthM: settings.runwayHalfWidthM,
});

type NumberFieldName = Exclude<keyof TrackingSettingsValues, "alertRecipients">;

/** A number input with its unit inside, e.g. "60 sec". */
function NumberField({
  name,
  label,
  unit,
  min,
  max,
  step = 1,
  required,
  error,
  register,
}: {
  name: NumberFieldName;
  label: string;
  unit: string;
  min: number;
  max?: number;
  step?: number | "any";
  required?: boolean;
  error?: FieldError;
  register: UseFormRegister<TrackingSettingsValues>;
}) {
  return (
    <LabeledField id={name} label={label} error={error} required={required}>
      <div className="relative">
        <Input
          type="number"
          inputMode={step === 1 ? "numeric" : "decimal"}
          min={min}
          max={max}
          step={step}
          dir="ltr"
          className={cn(controlClassName, "pe-12")}
          {...fieldA11yProps(name, error)}
          {...register(name, { valueAsNumber: true })}
        />
        <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-xs text-foreground-2">
          {unit}
        </span>
      </div>
    </LabeledField>
  );
}

/**
 * The club-wide tracking settings under the zones table, saved with
 * `PUT /v1/tracking/settings`: signal loss, flight detection, alert
 * recipients and the landing-detection limits (when the API sends them);
 * the rest is read-only.
 */
export default function TrackingSettings({ settings }: { settings: Settings }) {
  const t = useTranslations("Zones.settings");
  const tChannels = useTranslations("Alerts.rules.channels");
  const [saved, setSaved] = useState(false);
  // Without it the settings are shown but can't be changed
  const locked = !usePermission("manageOperations");

  const {
    control,
    register,
    reset,
    setError,
    handleSubmit,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<TrackingSettingsValues>({
    resolver: zodResolver(
      createTrackingSettingsSchema((key, values) => t(`errors.${key}`, values)),
    ),
    defaultValues: toValues(settings),
  });

  // Older backends don't send the limits; the section is left out then.
  const hasLandingLimits = LANDING_FIELDS.every(
    (field) => typeof settings[field] === "number",
  );

  async function onSubmit(values: TrackingSettingsValues) {
    setSaved(false);
    // Keep the API's channel order whatever order they were ticked in.
    const payload = {
      ...values,
      alertRecipients: ALERT_CHANNELS.filter((channel) =>
        values.alertRecipients.includes(channel),
      ),
    };
    const result = await updateTrackingSettings(payload);
    if (result.ok) {
      // The saved values are the new baseline, so "Save" turns off again.
      reset(payload);
      setSaved(true);
    } else {
      applyServerErrors(result, FIELDS, setError);
    }
  }

  const readOnly = [
    {
      key: "engineDetectionMethod",
      value: t.has(`engineMethods.${settings.engineDetectionMethod}` as "engineMethods.ignition")
        ? t(`engineMethods.${settings.engineDetectionMethod}` as "engineMethods.ignition")
        : settings.engineDetectionMethod,
    },
    {
      key: "dataRetentionMonths",
      value: t("monthsValue", { count: settings.dataRetentionMonths }),
    },
  ] as const;

  return (
    <form
      noValidate
      onSubmit={handleSubmit(onSubmit)}
      onChange={() => setSaved(false)}
      className="space-y-4 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:p-5"
    >
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 font-semibold text-foreground">
          <Settings2 className="size-4 text-foreground-2" />
          {t("title")}
        </h2>
        <p className="text-sm text-foreground-2">{t("description")}</p>
      </div>

      {errors.root?.server && (
        <ErrorNotice message={errors.root.server.message} />
      )}
      {saved && <Notice tone="success">{t("saved")}</Notice>}

      <fieldset disabled={locked} className="grid min-w-0 gap-4 md:grid-cols-3 disabled:[&_button]:pointer-events-none disabled:[&_button]:opacity-60">
        <NumberField
          name="signalLossTimeoutSec"
          label={t("signalLossTimeoutSec")}
          unit={t("secondsUnit")}
          min={1}
          required
          error={errors.signalLossTimeoutSec}
          register={register}
        />

        <NumberField
          name="flightDetectionSpeedKt"
          label={t("flightDetectionSpeedKt")}
          unit={t("knotsUnit")}
          min={1}
          required
          error={errors.flightDetectionSpeedKt}
          register={register}
        />

        <Controller
          control={control}
          name="alertRecipients"
          render={({ field, fieldState: { error } }) => (
            <fieldset className="grid content-start gap-2">
              <legend className="mb-2 text-sm leading-snug font-medium">
                {t("alertRecipients")}
                <span aria-hidden="true" className="text-destructive">
                  *
                </span>
              </legend>
              <div className="flex flex-wrap gap-2">
                {ALERT_CHANNELS.map((channel) => {
                  const Icon = CHANNEL_ICONS[channel];
                  const on = field.value.includes(channel);
                  return (
                    <button
                      key={channel}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setSaved(false);
                        field.onChange(
                          on
                            ? field.value.filter((item) => item !== channel)
                            : [...field.value, channel],
                        );
                      }}
                      className={cn(
                        "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm transition-colors",
                        on
                          ? "border-primary/50 bg-primary/10 text-primary"
                          : "border-border bg-card-2/40 text-foreground-2 hover:bg-card-2 hover:text-foreground",
                      )}
                    >
                      <Icon className="size-4" />
                      {tChannels(channel)}
                    </button>
                  );
                })}
              </div>
              {error && (
                <p role="alert" className="text-xs text-danger">
                  {error.message}
                </p>
              )}
            </fieldset>
          )}
        />
      </fieldset>

      {hasLandingLimits && (
        <fieldset
          disabled={locked}
          className="min-w-0 space-y-3 border-t border-border pt-4"
        >
          <div className="space-y-1">
            <legend className="text-sm font-semibold text-foreground">
              {t("landingTitle")}
            </legend>
            <p className="text-xs text-foreground-2">
              {t("landingDescription")}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {LANDING_FIELDS.map((name) => {
              const { min, max, unit } = LANDING_LIMITS[name];
              return (
                <NumberField
                  key={name}
                  name={name}
                  label={t(name)}
                  unit={t(UNIT_KEYS[unit])}
                  min={min}
                  max={max}
                  step="any"
                  required
                  error={errors[name]}
                  register={register}
                />
              );
            })}
          </div>
        </fieldset>
      )}

      <dl className="grid gap-2 border-t border-border pt-4 sm:grid-cols-2">
        {readOnly.map((item) => (
          <div key={item.key} className="flex items-center justify-between gap-3 sm:block">
            <dt className="text-xs text-foreground-2">{t(item.key)}</dt>
            <dd className="text-sm font-medium tabular-nums text-foreground sm:mt-0.5">
              {item.value}
            </dd>
          </div>
        ))}
      </dl>

      {!locked && (
        <div className="flex justify-end gap-2">
          {isDirty && (
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              className="border-border bg-card text-foreground hover:bg-card-2"
              onClick={() => reset(toValues(settings))}
            >
              {t("discard")}
            </Button>
        )}
        <Button type="submit" disabled={!isDirty || isSubmitting}>
          {isSubmitting && <LoaderCircle className="animate-spin" />}
          {t("save")}
        </Button>
      </div>
      )}
    </form>
  );
}
