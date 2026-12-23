import type { CommandError } from "./bindings";

type Code = CommandError["code"];
// The generated union requires both locales to cover every wire error.
export const errors = {
  en: {
    busy: "A resource is busy. Try again.",
    cancelled: "Cancelled",
    disconnected: "Connection lost",
    newerDatabase: "This database requires a newer version of workdoneX.",
    storage: "Cannot access local data.",
    invalidInput: "Invalid input.",
    update: "The update failed.",
  },
  de: {
    busy: "Eine Ressource ist belegt. Bitte erneut versuchen.",
    cancelled: "Abgebrochen",
    disconnected: "Verbindung unterbrochen",
    newerDatabase: "Diese Datenbank erfordert eine neuere Version von workdoneX.",
    storage: "Kein Zugriff auf lokale Daten.",
    invalidInput: "Ungültige Eingabe.",
    update: "Das Update ist fehlgeschlagen.",
  },
} satisfies Record<"en" | "de", Record<Code, string>>;

function isCode(value: unknown): value is Code {
  return typeof value === "string" && Object.hasOwn(errors.en, value);
}
export function errorCode(error: unknown): Code | "unknown" {
  return error && typeof error === "object" && "code" in error && isCode(error.code)
    ? error.code
    : "unknown";
}
