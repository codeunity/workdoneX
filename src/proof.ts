import { emit } from "@tauri-apps/api/event";
import { errorCode } from "./errors";
import { commands } from "./ipc";

// Exercise the real transport in both freshly installed test builds before updating.
export async function rehearse() {
  const version = await commands.version();
  const id = crypto.randomUUID();
  let cancelled = false;
  try {
    await commands.probe(id, (event) => {
      if (event.id === id && event.percent === 0) void commands.cancel(id);
    });
  } catch (error) {
    cancelled = errorCode(error) === "cancelled";
  }
  if (!cancelled) throw Error("Cancellation failed");
  let percent = 0;
  const next = crypto.randomUUID();
  await commands.probe(next, (event) => {
    if (event.id === next) percent = event.percent;
  });
  if (percent !== 100 || !version) throw Error("Progress failed");
  await emit("proof-ready");
}
