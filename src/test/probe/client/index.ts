/**
 * The probe plugin's browser client. Test code: built by `npm run build:probe` into dist/test-probe/public,
 * never part of dist/public or `npm start`. It imports shell types only (`import type`), never a shell file at run time.
 *
 * One screen `probe` at `#/probe`: it calls `probe_read` and shows the answer in an element with the probe's own CSS class. The
 * console shows one line from `install` and one from the first `render`, so the order (install before the first render) can be seen.
 */
import type { DashboardClientPlugin, ExtRoute, Registration } from "../../../client/pluginTypes.js";

let rendered = false;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (className !== "") n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

const probe: DashboardClientPlugin = {
  id: "probe",
  shellApi: "^0.1.0",
  install(api): Registration {
    console.info(`[probe] install (shell API ${api.version})`);
    return {
      active: () => true,
      screens: [
        {
          name: "probe",
          parse: (arg, query) => (arg === undefined && query.length === 0 ? { args: null } : null),
          format: () => "#/probe",
          navKey: () => "probe",
          async render(ctx, el, _route: ExtRoute) {
            if (!rendered) {
              rendered = true;
              console.info("[probe] first render");
            }
            ctx.header("Probe", "Probe plugin");
            const out = node("pre", "probe-answer", "Reading probe_read…");
            const refresh = node("button", "btn btn-secondary btn-sm", "Refresh");
            refresh.type = "button";
            const read = async (): Promise<void> => {
              out.textContent = "Reading probe_read…";
              const r = await ctx.call<unknown>("probe_read", {});
              if (!ctx.current()) return;
              out.textContent = r.ok ? JSON.stringify(r.value, null, 2) : `${r.error.code}: ${r.error.message}`;
            };
            refresh.addEventListener("click", () => void read());
            const card = node("section", "card");
            card.append(node("p", "", "The probe plugin's screen. Its read tool is probe_read; Refresh calls it again."), refresh, out);
            el.appendChild(card);
            await read();
          },
        },
      ],
    };
  },
};

export default probe;
