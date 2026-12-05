/** Runs once when the server starts. Starts the background alert worker. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAlertWorker } = await import("./lib/server/worker");
    startAlertWorker();
  }
}
