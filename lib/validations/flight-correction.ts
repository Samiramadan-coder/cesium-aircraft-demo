import { z } from "zod";
import { FLIGHT_TYPES } from "@/types/flights";

const MAX_BOOKING_REF = 50;

/** Empty pilot id = not confirmed (the API then uses the aircraft's default pilot). */
export const correctFlightSchema = z.object({
  pilotId: z.string(),
  flightType: z.enum(FLIGHT_TYPES),
  bookingRef: z.string().trim().max(MAX_BOOKING_REF),
});

export type CorrectFlightValues = z.infer<typeof correctFlightSchema>;
