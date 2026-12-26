// Test plugin of the browser tests: one default template with `columns` for the kind `builds` (no screens, no tools).
export default {
  id: "e2e",
  shellApi: "^0.1.0",
  install() {
    return {
      active: () => true,
      screens: [],
      resolvePreset(_meta, kind, preset) {
        return kind === "builds" && preset === null ? { columns: ["title", "status", "started"] } : null;
      },
    };
  },
};
