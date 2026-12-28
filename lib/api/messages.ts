import "server-only";

import type { Locale, Messages } from "next-intl";

import ar from "@/messages/ar.json";
import en from "@/messages/en.json";

import { resolveLocale } from "./locale";

// Imported directly instead of via getTranslations(), because the request
// config throws in Route Handlers and Server Actions
const messages: Record<Locale, Messages> = { en, ar };

export async function getGenericErrorMessage(locale?: Locale): Promise<string> {
  return messages[locale ?? (await resolveLocale())].Api.genericError;
}

