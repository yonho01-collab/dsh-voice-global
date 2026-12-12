/**
 * Browser bundle of real React + ReactDOM for the settings page test. Built by
 * `test/settings-real-react.mjs` with esbuild into a temp file and injected
 * into the Playwright page; it only needs to expose the hook table the plugin's
 * factory asks for, plus `createRoot` for mounting.
 */
import * as React from 'react'
import { createRoot } from 'react-dom/client'

globalThis.__vgRealReact = {
  ...React,
  createRoot,
}
