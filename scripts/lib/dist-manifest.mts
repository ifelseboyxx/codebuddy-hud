export const EXPECTED_DIST_FILES: readonly string[] = ['cli.mjs', 'hud.mjs', 'index.d.mts', 'index.mjs', 'mcp.mjs'];

export const EXECUTABLE_DIST_FILES: readonly string[] = ['cli.mjs', 'hud.mjs', 'mcp.mjs'];

export const EXECUTABLE_REPO_PATHS: readonly string[] = EXECUTABLE_DIST_FILES.map((file) => `dist/${file}`);
