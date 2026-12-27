import type { CommandError } from "./bindings";

type Code = CommandError["code"];
// The generated union requires both locales to cover every wire error.
export const errors = {
  en: {
    busy: "A resource is busy.",
    cancelled: "Cancelled",
    disconnected: "Connection lost",
    newerDatabase: "This database requires a newer version of workdoneX.",
    storage: "Cannot access local data.",
    invalidInput: "Invalid input.",
    gitMissing: "Git was not found. Install it and try again.",
    folder: "The folder cannot be read.",
    commit: "The commit cannot be read.",
    update: "The update failed.",
  },
  de: {
    busy: "Eine Ressource ist belegt.",
    cancelled: "Abgebrochen",
    disconnected: "Verbindung unterbrochen",
    newerDatabase: "Diese Datenbank erfordert eine neuere Version von workdoneX.",
    storage: "Kein Zugriff auf lokale Daten.",
    invalidInput: "Ungültige Eingabe.",
    gitMissing: "Git wurde nicht gefunden. Bitte installieren und erneut versuchen.",
    folder: "Der Ordner kann nicht gelesen werden.",
    commit: "Der Commit kann nicht gelesen werden.",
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
