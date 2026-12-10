// holos-wasm's entry module imports its .wasm as an ES module (the Wasm ESM-integration
// proposal), which Vite does not support. The worker instantiates the binary itself and hands
// the glue module the exports, the same arrangement turtle-editor-viewer uses.
declare module 'holos-wasm/holos_wasm_bg.js' {
  export function __wbg_set_wasm(exports: WebAssembly.Exports): void
  export const Store: typeof import('holos-wasm').Store
}
