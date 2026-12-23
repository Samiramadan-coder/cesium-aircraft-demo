"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { correctFlight } from "@/lib/actions/flights";
import {
  correctFlightSchema,
  type CorrectFlightValues,
} from "@/lib/validations/flight-correction";
import { usePermission } from "@/components/auth/permissions-provider";
import {
  FormSelect,
  applyServerErrors,
  controlClassName,
} from "@/components/form/form-controls";
import { LabeledField, fieldA11yProps } from "@/components/form/labeled-field";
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
import {
  CancelButton,
  ErrorNotice,
  dialogContentClassName,
  dialogFooterClassName,
} from "@/components/trackers/feedback";
import { FLIGHT_TYPES, type Flight } from "@/types/flights";
import type { TrackedPilot } from "@/types/tracking";
import { useFlightType } from "../../engine-flight-hours/shared";

/** Select value for "pilot not confirmed" (a select item can't be empty). */
const NO_PILOT = "none";

/**
 * Operations set the real pilot, the flight type and the booking reference
 * of a flight (ET-25). Shown only to users who may manage operations.
 */
export default function CorrectFlightDialog({
  flight,
  pilots,
}: {
  flight: Flight;
  pilots: TrackedPilot[];
}) {
  const t = useTranslations("Flights.details.correct");
  const flightType = useFlightType();
  const canManage = usePermission("manageOperations");
  const [open, setOpen] = useState(false);

  // An unconfirmed pilot is only the aircraft's default: start from "not
  // confirmed" so saving doesn't confirm it by accident.
  const current: CorrectFlightValues = {
    pilotId:
      flight.pilotId && flight.pilotConfirmed !== false
        ? flight.pilotId
        : NO_PILOT,
    flightType: (FLIGHT_TYPES as readonly string[]).includes(flight.flightType)
      ? (flight.flightType as CorrectFlightValues["flightType"])
      : "training",
    bookingRef: flight.bookingRef ?? "",
  };

  const {
    control,
    register,
    reset,
    setError,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CorrectFlightValues>({
    resolver: zodResolver(correctFlightSchema),
    defaultValues: current,
  });

  useEffect(() => {
    if (open) reset(current);
    // `current` is rebuilt every render; reset only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reset]);

  if (!canManage) return null;

  // Inactive pilots stay listed only when the flight already has them.
  const pilotItems = [
    { value: NO_PILOT, label: t("pilotNotConfirmed") },
    ...pilots
      .filter((pilot) => pilot.active || pilot.id === flight.pilotId)
      .map((pilot) => ({ value: pilot.id, label: pilot.name })),
  ];

  async function onSubmit(values: CorrectFlightValues) {
    const result = await correctFlight(flight.id, {
      pilotId: values.pilotId === NO_PILOT ? null : values.pilotId,
      flightType: values.flightType,
      bookingRef: values.bookingRef || null,
    });
    if (result.ok) setOpen(false);
    else
      applyServerErrors(
        result,
        ["pilotId", "flightType", "bookingRef"],
        setError,
      );
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-foreground-2"
        onClick={() => setOpen(true)}
      >
        <Pencil />
        {t("open")}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={`${dialogContentClassName} sm:max-w-md`}>
          <form
            noValidate
            onSubmit={handleSubmit(onSubmit)}
            className="grid gap-4"
          >
            <DialogHeader>
              <DialogTitle className="text-lg font-semibold">
                {t("title")}
              </DialogTitle>
              <DialogDescription className="text-foreground-2">
                {t("description", { id: flight.id.toUpperCase() })}
              </DialogDescription>
            </DialogHeader>

            {errors.root?.server?.message && (
              <ErrorNotice message={errors.root.server.message} />
            )}

            <FormSelect
              control={control}
              name="pilotId"
              id="correct-pilotId"
              label={t("pilot")}
              items={pilotItems}
            />
            <FormSelect
              control={control}
              name="flightType"
              id="correct-flightType"
              label={t("flightType")}
              items={FLIGHT_TYPES.map((value) => ({
                value,
                label: flightType(value),
              }))}
            />
            <LabeledField
              id="correct-bookingRef"
              label={t("bookingRef")}
              error={errors.bookingRef}
            >
              <Input
                autoComplete="off"
                placeholder="TRN-0042"
                className={controlClassName}
                {...fieldA11yProps("correct-bookingRef", errors.bookingRef)}
                {...register("bookingRef")}
              />
            </LabeledField>
            <p className="text-xs text-foreground-2">{t("hint")}</p>

            <DialogFooter className={dialogFooterClassName}>
              <CancelButton />
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting && <LoaderCircle className="animate-spin" />}
                {t("submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
