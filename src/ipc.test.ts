import { it, expect } from "vitest";
import { errorCode } from "./errors";
it("only exposes known error codes", () => {
  expect(errorCode({ code: "cancelled" })).toBe("cancelled");
  expect(errorCode({ code: "storage" })).toBe("storage");
  expect(errorCode({ code: "newerDatabase" })).toBe("newerDatabase");
  expect(errorCode({ code: "toString" })).toBe("unknown");
  expect(errorCode("sensitive raw error")).toBe("unknown");
});
