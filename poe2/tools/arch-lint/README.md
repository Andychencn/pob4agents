# `@pob4agents/arch-lint`

TypeScript Compiler API + workspace manifest architecture gate for the PoB4Agents monorepo.

## Enforced Rules

1. **`dag`**: Exact L0->L2 dependency allowlist across `packages/*`, `apps/*`, and `tools/*` checked in both `package.json` manifests and TypeScript `import` / `export ... from` / dynamic `import()` / `require()` AST nodes, plus workspace-boundary relative escape checks and cycle detection.
2. **`isomorphic`**: `packages/{schema,core,craft,solvers}` must not import `node:*`, bare Node builtins, or `koffi` (only `node:test` / `node:assert` harness imports are allowed inside test files).
3. **`koffi-owner`**: Only `packages/lua-bridge` may depend on or import `koffi`.
4. **`type-safety`**: Zero explicit `any`, zero suppression directives, and zero `as <Type>` / `<Type>expr` assertions (only `as const` is allowed).
5. **`code-budget`**: Source `.ts/.mts/.mjs` `<= 650` lines and `<= 24,000` bytes; tests `<= 1,000` lines and `<= 38,000` bytes; functions and methods `<= 200` lines.
6. **`asset-ssot`**: Zero symlinks, zero `.lua` files, zero duplicate PoE2 static data bundles inside `packages/`, `apps/`, or `tools/`, and zero retired Python path strings. Runtime Lua/data assets live strictly in `assets/{lua,data}/` (SSOT).
7. **`no-local-paths`**: Zero hardcoded Windows drive paths or POSIX user home paths inside `packages/`, `apps/`, or `tools/`.
8. **`skill-budget`**: Enforces `skill/SKILL.md` size (`<= 6,500B` CRLF / `<= 6,250B` LF), lines (`<= 160`), single-line code points (`<= 220`), frontmatter description (`<= 420` chars), top guardrails, and reference link integrity.

## Usage

```bash
pnpm arch-lint
# or directly against any directory:
node tools/arch-lint/dist/src/cli.js --root .
```
