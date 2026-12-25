import { it, expect } from "vitest";
import { isoDay, range, type Scope } from "./scope";

it.each<[Scope["unit"], number, string, string, string]>([
  ["day", 0, "2026-01-01", "2026-01-01", "2026-01-01"],
  ["day", -1, "2026-01-01", "2025-12-31", "2025-12-31"],
  // A Sunday belongs to the week that began on Monday.
  ["week", 0, "2026-01-04", "2025-12-29", "2026-01-04"],
  ["week", -1, "2026-01-04", "2025-12-22", "2025-12-28"],
  ["week", 0, "2026-01-05", "2026-01-05", "2026-01-11"],
  ["month", -1, "2024-03-31", "2024-02-01", "2024-02-29"],
  ["month", -13, "2026-01-31", "2024-12-01", "2024-12-31"],
])("covers whole calendar days: %s %i on %s", (unit, offset, today, first, last) => {
  const days = range({ unit, offset }, new Date(`${today}T12:00`)).map(isoDay);
  expect(days).toEqual([first, last]);
});
