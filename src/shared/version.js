/**
 * Release label shown in the existing titles of the plugin.
 *
 * Single source: scripts/build.mjs reads package.json and replaces
 * __VG_RELEASE__ through esbuild's define table. The displayed label and the
 * installed package version therefore cannot drift apart.
 */
export const vgRelease = __VG_RELEASE__
