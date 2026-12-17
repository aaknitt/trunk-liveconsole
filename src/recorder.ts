// The connection to the recorder. The recorder serves its own client at /api/client.js, so an
// interface always matches the recorder that serves it; it's loaded at run time, never bundled.
//
// There are two kinds of connection, because `listen` takes one filter per connection:
//   • one `meta` connection for everything shown (the calls on the air, recorded calls, names);
//     it never asks for audio, so it goes on whether or not any card is playing;
//   • one audio connection for each card whose audio is on, which asks for just what that card
//     plays, and is closed when the card's audio is turned off (the recorder then stops sending it).

import type { ClientModule, Recorder } from "./types.ts";

const CLIENT_URL = "/api/client.js";

let loaded: Promise<ClientModule> | null = null;

/** The recorder's client library (once). */
export function loadClient(): Promise<ClientModule> {
  loaded ??= import(/* @vite-ignore */ CLIENT_URL).then((m) => m as ClientModule);
  return loaded;
}

/** The short name of the system a live-audio chunk names by number, or "". */
export function systemNameOf(meta: Recorder, system: number): string {
  return meta.status?.systemNames?.[system] ?? "";
}
