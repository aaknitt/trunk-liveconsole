import { render } from "preact";
import { App } from "./App.tsx";
import { TrpHost } from "./hosts/trp.ts";
import { loadClient } from "./recorder.ts";
import "./styles.css";

const root = document.getElementById("app")!;

async function boot() {
  try {
    const mod = await loadClient();
    const meta = new mod.TrunkClient();
    render(<App host={new TrpHost(mod, meta)} />, root);
  } catch (e) {
    render(
      <div class="app">
        <div class="panel" style={{ marginTop: 24 }}>
          <h2>Can't reach the recorder</h2>
          <p class="muted">
            This page gets its connection from the recorder that serves it (<code>/api/client.js</code>). Open it from a Trunk Recorder Pro interface address, or run <code>trunk-pro --ui dist</code>.
          </p>
          <p class="small muted">{String(e)}</p>
        </div>
      </div>,
      root,
    );
  }
}

void boot();
