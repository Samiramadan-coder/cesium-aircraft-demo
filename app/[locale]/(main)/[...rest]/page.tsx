import { notFound } from "next/navigation";

/**
 * Any other URL: the not-found page inside the app (sidebar, language)
 * instead of Next's bare default.
 */
export default function UnknownPage() {
  notFound();
}
