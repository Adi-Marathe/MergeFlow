import { posix } from "node:path";
import { getInstallationClient } from "./githubApp.js";

const SOURCE_EXTENSIONS = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".py"];
const IGNORED_SEGMENTS = new Set(["node_modules", "dist", "build", "coverage", ".next", "vendor", "third_party"]);
const MAX_SOURCE_FILES = 2500;

export type BuiltGraph = {
  nodes: Array<{ path: string; group: string; importCount: number; dependentCount: number; pageRank: number }>;
  edges: Array<{ source: string; target: string }>;
  warningCount: number;
};

function isSourceFile(path: string): boolean {
  const segments = path.split("/");
  return !segments.some((segment) => IGNORED_SEGMENTS.has(segment)) && SOURCE_EXTENSIONS.some((ext) => path.endsWith(ext));
}

function importsFromJavaScript(source: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /\bimport\s+(?:[^"']*?\s+from\s*)?["']([^"']+)["']/g,
    /\bexport\s+[^"']*?\s+from\s*["']([^"']+)["']/g,
    /\b(?:require|import)\s*\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
}

function importsFromPython(source: string): string[] {
  const found = new Set<string>();
  let pending = "";
  let depth = 0;
  const logicalLines: string[] = [];

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line && !pending) continue;
    pending = pending ? `${pending} ${line}` : line;
    depth += (line.match(/[([{]/g) ?? []).length - (line.match(/[)\]}]/g) ?? []).length;
    const continued = rawLine.trimEnd().endsWith("\\");
    if (depth <= 0 && !continued) {
      logicalLines.push(pending.replace(/\\\s*$/, "").trim());
      pending = "";
      depth = 0;
    }
  }
  if (pending) logicalLines.push(pending.replace(/\\\s*$/, "").trim());

  const importedNames = (value: string) => value
    .replace(/^\(|\)$/g, "")
    .split(",")
    .map((name) => name.trim().replace(/\s+as\s+\w+$/, ""))
    .filter((name) => /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(name));

  for (const line of logicalLines) {
    const fromMatch = line.match(/^from\s+(\.*(?:[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)?)\s+import\s+(.+)$/);
    if (fromMatch) {
      const moduleName = fromMatch[1];
      const names = importedNames(fromMatch[2]);
      if (moduleName && (!/^\.+$/.test(moduleName) || names.length === 0)) found.add(moduleName);
      for (const imported of names) {
        const separator = moduleName && !moduleName.endsWith(".") ? "." : "";
        found.add(`${moduleName}${separator}${imported}`);
      }
      continue;
    }

    const importMatch = line.match(/^import\s+(.+)$/);
    if (importMatch) {
      for (const imported of importedNames(importMatch[1])) found.add(imported);
    }
  }
  return [...found].filter(Boolean);
}

function importsFrom(source: string, path: string): string[] {
  return path.endsWith(".py") ? importsFromPython(source) : importsFromJavaScript(source);
}

function resolveRelativeImport(importer: string, specifier: string, knownFiles: Set<string>, moduleRoots: string[]): string | null {
  if (importer.endsWith(".py")) {
    const relative = specifier.match(/^(\.+)(.*)$/);
    let bases: string[];
    let modulePath: string;
    if (relative) {
      let packagePath = posix.dirname(importer);
      for (let level = 1; level < relative[1].length; level += 1) {
        packagePath = posix.dirname(packagePath);
        if (packagePath === ".") packagePath = "";
      }
      bases = [posix.normalize(posix.join(packagePath, relative[2].replace(/\./g, "/")))];
      modulePath = "";
    } else {
      modulePath = specifier.replace(/\./g, "/");
      bases = moduleRoots.map((root) => posix.normalize(posix.join(root, modulePath)));
    }
    for (const base of bases) {
      const candidates = [`${base}.py`, `${base}/__init__.py`];
      const match = candidates.find((candidate) => knownFiles.has(candidate));
      if (match) return match;
    }
    return null;
  }
  if (!specifier.startsWith(".")) return null;
  const base = posix.normalize(posix.join(posix.dirname(importer), specifier));
  const jsExtensions = SOURCE_EXTENSIONS.filter((extension) => extension !== ".py");
  const candidates = [base, ...jsExtensions.map((extension) => `${base}${extension}`), ...jsExtensions.map((extension) => `${base}/index${extension}`)];
  return candidates.find((candidate) => knownFiles.has(candidate)) ?? null;
}

function calculatePageRank(paths: string[], edges: Array<{ source: string; target: string }>): Map<string, number> {
  const damping = 0.85;
  const outgoing = new Map(paths.map((path) => [path, [] as string[]]));
  for (const edge of edges) outgoing.get(edge.source)?.push(edge.target);
  let ranks = new Map(paths.map((path) => [path, paths.length ? 1 / paths.length : 0]));

  for (let iteration = 0; iteration < 20; iteration += 1) {
    const next = new Map(paths.map((path) => [path, paths.length ? (1 - damping) / paths.length : 0]));
    for (const [source, targets] of outgoing) {
      if (targets.length === 0) {
        const share = (damping * (ranks.get(source) ?? 0)) / Math.max(paths.length, 1);
        for (const path of paths) next.set(path, (next.get(path) ?? 0) + share);
        continue;
      }
      const share = (damping * (ranks.get(source) ?? 0)) / targets.length;
      for (const target of targets) next.set(target, (next.get(target) ?? 0) + share);
    }
    ranks = next;
  }
  return ranks;
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await map(items[index]);
    }
  }));
  return results;
}

export async function buildRepositoryGraph(repository: {
  owner: string;
  name: string;
  defaultBranch: string;
  installationId: number;
}, onProgress?: (stage: string, files: number, edges: number) => Promise<void>): Promise<BuiltGraph> {
  const client = await getInstallationClient(repository.installationId);
  const branch = await client.repos.getBranch({ owner: repository.owner, repo: repository.name, branch: repository.defaultBranch });
  const tree = await client.git.getTree({
    owner: repository.owner,
    repo: repository.name,
    tree_sha: branch.data.commit.commit.tree.sha,
    recursive: "true",
  });
  if (tree.data.truncated) throw new Error("GitHub truncated the repository tree; no complete graph was saved.");

  const files = tree.data.tree.filter((item) => item.type === "blob" && item.path && isSourceFile(item.path));
  await onProgress?.("Extracting source files", files.length, 0);
  if (files.length === 0) {
    throw new Error("No supported source files were found. MergeFlow currently scans JavaScript, TypeScript, and Python files.");
  }
  if (files.length > MAX_SOURCE_FILES) {
    throw new Error(`This repository has ${files.length} source files; the prototype limit is ${MAX_SOURCE_FILES}. No partial graph was saved.`);
  }

  const knownFiles = new Set(files.map((item) => item.path!));
  const moduleRootNames = new Set(["src", "app", "lib", "backend", "python"]);
  const moduleRoots = new Set<string>([""]);
  for (const path of knownFiles) {
    const segments = path.split("/");
    for (let index = 1; index < segments.length; index += 1) {
      if (index === 1 || moduleRootNames.has(segments[index - 1])) moduleRoots.add(segments.slice(0, index).join("/"));
    }
  }
  const sources = await mapWithConcurrency(files, 8, async (file) => {
    try {
      if (!file.sha || (file.size ?? 0) > 1_000_000) return { path: file.path!, imports: [] as string[], warning: true };
      const blob = await client.git.getBlob({ owner: repository.owner, repo: repository.name, file_sha: file.sha });
      const source = Buffer.from(blob.data.content, "base64").toString("utf8");
      return { path: file.path!, imports: importsFrom(source, file.path!), warning: false };
    } catch {
      return { path: file.path!, imports: [] as string[], warning: true };
    }
  });
  await onProgress?.("Analyzing imports", sources.length, 0);

  const edges = new Map<string, { source: string; target: string }>();
  for (const file of sources) {
    for (const specifier of file.imports) {
      const target = resolveRelativeImport(file.path, specifier, knownFiles, [...moduleRoots]);
      if (target) edges.set(`${file.path}\0${target}`, { source: file.path, target });
    }
  }

  const edgeList = [...edges.values()];
  await onProgress?.("Calculating graph metrics", sources.length, edgeList.length);
  const incoming = new Map(sources.map((file) => [file.path, 0]));
  const outgoing = new Map(sources.map((file) => [file.path, 0]));
  for (const edge of edgeList) {
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1);
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  }
  const ranks = calculatePageRank(sources.map((file) => file.path), edgeList);
  const nodes = sources.map((file) => ({
    path: file.path,
    group: file.path.split("/")[0] || "root",
    importCount: outgoing.get(file.path) ?? 0,
    dependentCount: incoming.get(file.path) ?? 0,
    pageRank: ranks.get(file.path) ?? 0,
  }));

  return { nodes, edges: edgeList, warningCount: sources.filter((file) => file.warning).length };
}
