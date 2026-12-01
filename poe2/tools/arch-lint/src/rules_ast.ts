// SPDX-License-Identifier: GPL-3.0-only
import { builtinModules } from "node:module";
import path from "node:path";
import ts from "typescript";
import {
  extractInternalPackageName,
  isClipboardPackageSpecifier,
  isInternalDependencyAllowed,
  isIsomorphicWorkspace,
  isKoffiOwnerWorkspace,
} from "./rules_manifest.js";
import {
  type ArchViolation,
  CODE_BUDGET_LIMITS,
  isTestFilePath,
  KOFFI_OWNER_REL_DIR,
  toPosixPath,
  type WorkspacePackage,
} from "./types.js";

const BARE_NODE_BUILTINS: ReadonlySet<string> = new Set([
  ...builtinModules.map((mod) => mod.replace(/^node:/, "").split("/")[0] ?? mod),
  "fs",
  "path",
  "child_process",
  "os",
  "crypto",
  "worker_threads",
  "net",
  "http",
  "https",
  "url",
  "module",
  "stream",
  "util",
  "zlib",
]);

/**
 * Node builtins allowed ONLY inside `test/**` of isomorphic packages for test runner &
 * offline fixture loading (NEVER allowed in `src/**`; `node:os`, `node:child_process`,
 * and `koffi` remain forbidden even in `test/**`).
 */
const ALLOWED_TEST_HARNESS_IMPORTS: ReadonlySet<string> = new Set([
  "node:test",
  "node:assert",
  "node:assert/strict",
  "assert",
  "assert/strict",
  "node:fs",
  "node:fs/promises",
  "node:path",
  "node:url",
  "node:zlib",
  "node:util",
]);

const FORBIDDEN_ISOMORPHIC_GLOBALS: ReadonlySet<string> = new Set([
  "process",
  "Buffer",
  "__dirname",
  "__filename",
]);

const FORBIDDEN_GLOBAL_THIS_PROPS: ReadonlySet<string> = new Set([
  "process",
  "Buffer",
  "navigator",
]);

const FORBIDDEN_TS_DIRECTIVE_RE = /@ts-(?:ignore|expect-error)\b/;

interface ExtractedImport {
  readonly specifier: string;
  readonly line: number;
}

function getLineNumber(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function isTypeScriptFile(relPosixPath: string): boolean {
  return /\.(?:ts|mts|cts|tsx)$/i.test(relPosixPath);
}

function isBudgetCheckedFile(relPosixPath: string): boolean {
  return /\.(?:ts|mts|mjs)$/i.test(relPosixPath);
}

function countLines(content: string): number {
  if (content.length === 0) {
    return 0;
  }
  const normalized = content.replace(/\r?\n$/, "");
  return normalized.length === 0 ? 1 : normalized.split(/\r?\n/).length;
}

function isConstAssertion(node: ts.AsExpression): boolean {
  return (
    ts.isTypeReferenceNode(node.type) &&
    ts.isIdentifier(node.type.typeName) &&
    node.type.typeName.text === "const"
  );
}

function isSuiteWrapperCallback(node: ts.Node): boolean {
  const parent = node.parent;
  if (!ts.isCallExpression(parent)) {
    return false;
  }
  const expr = parent.expression;
  if (ts.isIdentifier(expr)) {
    return expr.text === "describe" || expr.text === "suite";
  }
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
    return expr.expression.text === "describe" || expr.expression.text === "suite";
  }
  return false;
}

function describeFunctionNode(node: ts.FunctionLikeDeclaration): string {
  if (
    (ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)) &&
    node.name !== undefined
  ) {
    return node.name.getText();
  }
  if (ts.isConstructorDeclaration(node)) {
    return "constructor";
  }
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  if (ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  return "<anonymous>";
}

function isNonReferenceIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    return true;
  }
  if (ts.isPropertyAssignment(parent) && parent.name === node) {
    return true;
  }
  if (
    (ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isEnumMember(parent) ||
      ts.isParameter(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isTypeParameterDeclaration(parent) ||
      ts.isBindingElement(parent)) &&
    parent.name === node
  ) {
    return true;
  }
  if (ts.isLabeledStatement(parent) && parent.label === node) {
    return true;
  }
  if (
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isExportSpecifier(parent)
  ) {
    return true;
  }
  return false;
}

function collectImports(sf: ts.SourceFile): ExtractedImport[] {
  const imports: ExtractedImport[] = [];

  function visit(node: ts.Node): void {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      imports.push({
        specifier: node.moduleSpecifier.text,
        line: getLineNumber(sf, node.moduleSpecifier.getStart(sf)),
      });
    } else if (ts.isCallExpression(node)) {
      const firstArg = node.arguments[0];
      if (firstArg !== undefined && ts.isStringLiteral(firstArg)) {
        const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const isRequireCall =
          ts.isIdentifier(node.expression) && node.expression.text === "require";
        if (isDynamicImport || isRequireCall) {
          imports.push({
            specifier: firstArg.text,
            line: getLineNumber(sf, firstArg.getStart(sf)),
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
  return imports;
}

function checkForbiddenComments(
  sf: ts.SourceFile,
  text: string,
  relPosixPath: string,
): ArchViolation[] {
  const violations: ArchViolation[] = [];
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );

  let token = scanner.scan();
  while (token !== ts.SyntaxKind.EndOfFileToken) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      const comment = scanner.getTokenText();
      const match = FORBIDDEN_TS_DIRECTIVE_RE.exec(comment);
      if (match !== null) {
        const pos = scanner.getTokenPos() + match.index;
        violations.push({
          rule: "type-safety",
          file: relPosixPath,
          line: getLineNumber(sf, pos),
          message: `Forbidden TypeScript suppression comment '${match[0]}'.`,
          fix: "Fix the underlying type error instead of suppressing the compiler.",
        });
      }
    }
    token = scanner.scan();
  }
  return violations;
}

function isKoffiSpecifier(specifier: string): boolean {
  return specifier === "koffi" || specifier.startsWith("koffi/");
}

function isNodeBuiltinSpecifier(specifier: string): boolean {
  if (specifier.startsWith("node:")) {
    return true;
  }
  const rootSegment = specifier.split("/")[0] ?? specifier;
  return BARE_NODE_BUILTINS.has(rootSegment);
}

function findWorkspaceForFile(
  absPath: string,
  workspaces: readonly WorkspacePackage[],
): WorkspacePackage | null {
  const normalized = toPosixPath(path.resolve(absPath));
  for (const ws of workspaces) {
    const wsPrefix = `${toPosixPath(path.resolve(ws.absDir))}/`;
    if (normalized.startsWith(wsPrefix)) {
      return ws;
    }
  }
  return null;
}

function checkImportRules(
  absPath: string,
  relPosixPath: string,
  imports: readonly ExtractedImport[],
  ownerWs: WorkspacePackage | null,
  workspaces: readonly WorkspacePackage[],
  byName: ReadonlyMap<string, WorkspacePackage>,
): ArchViolation[] {
  const violations: ArchViolation[] = [];
  const isTest = isTestFilePath(relPosixPath);

  for (const imp of imports) {
    const spec = imp.specifier;

    // Rule 3: koffi-owner
    if (isKoffiSpecifier(spec) && (ownerWs === null || !isKoffiOwnerWorkspace(ownerWs))) {
      violations.push({
        rule: "koffi-owner",
        file: relPosixPath,
        line: imp.line,
        message: `Forbidden 'koffi' import '${spec}' outside '${KOFFI_OWNER_REL_DIR}'.`,
        fix: "Use @pob4agents/lua-bridge for all native FFI access.",
      });
    }

    // Rule 2: isomorphic
    if (ownerWs !== null && isIsomorphicWorkspace(ownerWs)) {
      if (isKoffiSpecifier(spec)) {
        violations.push({
          rule: "isomorphic",
          file: relPosixPath,
          line: imp.line,
          message: `Isomorphic package '${ownerWs.name}' must not import '${spec}'.`,
          fix: "Keep L0/L1 pure isomorphic packages free of native FFI modules.",
        });
      } else if (isClipboardPackageSpecifier(spec)) {
        violations.push({
          rule: "isomorphic",
          file: relPosixPath,
          line: imp.line,
          message: `Isomorphic package '${ownerWs.name}' must not import clipboard module '${spec}'.`,
          fix: "Keep OS clipboard access strictly inside apps/cli.",
        });
      } else if (isNodeBuiltinSpecifier(spec)) {
        const allowedInTest = isTest && ALLOWED_TEST_HARNESS_IMPORTS.has(spec);
        if (!allowedInTest) {
          violations.push({
            rule: "isomorphic",
            file: relPosixPath,
            line: imp.line,
            message: `Isomorphic package '${ownerWs.name}' must not import Node builtin '${spec}'.`,
            fix: "Remove Node-specific imports or inject platform capabilities via @pob4agents/core interfaces.",
          });
        }
      }
    }

    // Rule 1: dag (scoped package imports + cross-workspace relative escapes)
    if (ownerWs !== null) {
      const internalPkg = extractInternalPackageName(spec);
      if (internalPkg !== null) {
        const check = isInternalDependencyAllowed(ownerWs, internalPkg, byName, isTest);
        if (!check.allowed) {
          violations.push({
            rule: "dag",
            file: relPosixPath,
            line: imp.line,
            message: `${check.reason} (imported as '${spec}')`,
            fix: check.fix,
          });
        }
      } else if (spec.startsWith(".")) {
        const resolved = path.resolve(path.dirname(absPath), spec);
        const targetWs = findWorkspaceForFile(resolved, workspaces);
        if (targetWs !== null && targetWs.relDir !== ownerWs.relDir) {
          violations.push({
            rule: "dag",
            file: relPosixPath,
            line: imp.line,
            message: `Relative import '${spec}' crosses workspace boundary into '${targetWs.name}'.`,
            fix: "Import via the workspace package name if permitted by the L0-L2 DAG.",
          });
        }
      }
    }
  }

  return violations;
}

export function checkCodeFileAst(
  absPath: string,
  relPosixPath: string,
  text: string,
  byteLength: number,
  ownerWs: WorkspacePackage | null,
  workspaces: readonly WorkspacePackage[],
  byName: ReadonlyMap<string, WorkspacePackage>,
): ArchViolation[] {
  const violations: ArchViolation[] = [];
  const isTs = isTypeScriptFile(relPosixPath);
  const isTest = isTestFilePath(relPosixPath);
  const enforceIsomorphicGlobals = ownerWs !== null && isIsomorphicWorkspace(ownerWs) && !isTest;
  const scriptKind = isTs ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(absPath, text, ts.ScriptTarget.Latest, true, scriptKind);

  // Rule 5: file-level code budget
  if (isBudgetCheckedFile(relPosixPath)) {
    const lineCount = countLines(text);
    const maxLines = isTest ? CODE_BUDGET_LIMITS.testMaxLines : CODE_BUDGET_LIMITS.sourceMaxLines;
    const maxBytes = isTest ? CODE_BUDGET_LIMITS.testMaxBytes : CODE_BUDGET_LIMITS.sourceMaxBytes;
    const kindLabel = isTest ? "test" : "source";
    if (lineCount > maxLines) {
      violations.push({
        rule: "code-budget",
        file: relPosixPath,
        line: lineCount,
        message: `${kindLabel} file has ${lineCount} lines (max ${maxLines}).`,
        fix: "Split cohesive responsibilities into smaller modules.",
      });
    }
    if (byteLength > maxBytes) {
      violations.push({
        rule: "code-budget",
        file: relPosixPath,
        line: 1,
        message: `${kindLabel} file size is ${byteLength} bytes (max ${maxBytes}).`,
        fix: "Split the file to stay within the byte budget.",
      });
    }
  }

  // Rule 1, 2, 3: imports
  const imports = collectImports(sf);
  violations.push(...checkImportRules(absPath, relPosixPath, imports, ownerWs, workspaces, byName));

  // Rule 4: comment suppressions
  if (isTs) {
    violations.push(...checkForbiddenComments(sf, text, relPosixPath));
  }

  // Rule 2 (isomorphic globals in src/), Rule 4 (type-safety AST) & Rule 5 (function length budget)
  function visit(node: ts.Node): void {
    if (enforceIsomorphicGlobals && ownerWs !== null) {
      if (
        ts.isIdentifier(node) &&
        FORBIDDEN_ISOMORPHIC_GLOBALS.has(node.text) &&
        !isNonReferenceIdentifier(node)
      ) {
        violations.push({
          rule: "isomorphic",
          file: relPosixPath,
          line: getLineNumber(sf, node.getStart(sf)),
          message: `Isomorphic package '${ownerWs.name}' src/ must not reference Node/OS global '${node.text}'.`,
          fix: "Keep packages/{schema,core,craft,solvers}/src free of process/Buffer/__dirname/__filename globals.",
        });
      } else if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
        const objName = node.expression.text;
        const propName = node.name.text;
        if (objName === "navigator" && propName === "clipboard") {
          violations.push({
            rule: "isomorphic",
            file: relPosixPath,
            line: getLineNumber(sf, node.getStart(sf)),
            message: `Isomorphic package '${ownerWs.name}' src/ must not access 'navigator.clipboard'.`,
            fix: "Keep clipboard access strictly inside apps/cli.",
          });
        } else if (objName === "globalThis" && FORBIDDEN_GLOBAL_THIS_PROPS.has(propName)) {
          violations.push({
            rule: "isomorphic",
            file: relPosixPath,
            line: getLineNumber(sf, node.getStart(sf)),
            message: `Isomorphic package '${ownerWs.name}' src/ must not access 'globalThis.${propName}'.`,
            fix: "Inject platform capabilities via @pob4agents/core interfaces instead of reading host globals.",
          });
        }
      }
    }

    if (isTs) {
      if (node.kind === ts.SyntaxKind.AnyKeyword) {
        violations.push({
          rule: "type-safety",
          file: relPosixPath,
          line: getLineNumber(sf, node.getStart(sf)),
          message: "Explicit 'any' type is forbidden.",
          fix: "Use 'unknown' with type guards or explicit domain interfaces.",
        });
      } else if (ts.isAsExpression(node) && !isConstAssertion(node)) {
        violations.push({
          rule: "type-safety",
          file: relPosixPath,
          line: getLineNumber(sf, node.getStart(sf)),
          message: `Unsafe type assertion 'as ${node.type.getText(sf)}' is forbidden (only 'as const' is allowed).`,
          fix: "Narrow values with type guards, Zod schemas, or 'satisfies'.",
        });
      } else if (ts.isTypeAssertionExpression(node)) {
        violations.push({
          rule: "type-safety",
          file: relPosixPath,
          line: getLineNumber(sf, node.getStart(sf)),
          message: `Angle-bracket type assertion '<${node.type.getText(sf)}>' is forbidden.`,
          fix: "Narrow values with type guards or Zod schemas.",
        });
      }
    }

    if (
      isBudgetCheckedFile(relPosixPath) &&
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node) ||
        ts.isConstructorDeclaration(node))
    ) {
      const skipSuite = isTest && isSuiteWrapperCallback(node);
      if (!skipSuite) {
        const startLine = getLineNumber(sf, node.getStart(sf));
        const endLine = getLineNumber(sf, node.getEnd());
        const fnLines = endLine - startLine + 1;
        if (fnLines > CODE_BUDGET_LIMITS.functionMaxLines) {
          violations.push({
            rule: "code-budget",
            file: relPosixPath,
            line: startLine,
            message: `Function '${describeFunctionNode(node)}' spans ${fnLines} lines (max ${CODE_BUDGET_LIMITS.functionMaxLines}).`,
            fix: "Extract helper functions so each function stays <= 200 lines.",
          });
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return violations;
}
