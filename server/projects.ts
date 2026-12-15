import { access, mkdir, readdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import { execCommand, spawnProcess, type PluginHandlerContext } from "@getpaseo/plugin/server";
import type {
  deleteProjectRpc,
  listSubdirectoriesRpc,
  openInFileManagerRpc,
  registerProjectRpc,
  renameProjectRpc,
} from "../shared/rpc";

const IGNORED_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "__pycache__",
  "venv",
  "vendor",
]);

function normalizePath(p: string): string {
  const expanded = p.startsWith("~/") || p === "~" ? path.join(os.homedir(), p.slice(1)) : p;
  return path.resolve(expanded);
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function isGitDirectory(dirPath: string): Promise<boolean> {
  return pathExists(path.join(dirPath, ".git"));
}

export async function listSubdirectories({
  parentPath,
}: RpcInput<typeof listSubdirectoriesRpc>) {
  const resolvedParent = normalizePath(parentPath);
  const dirents = await readdir(resolvedParent, { withFileTypes: true });

  const entries: Array<{ name: string; path: string; isGitRepo: boolean }> = [];

  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue;
    if (dirent.name.startsWith(".") || IGNORED_DIRS.has(dirent.name)) continue;

    const fullPath = path.join(resolvedParent, dirent.name);
    const isGitRepo = await isGitDirectory(fullPath);
    entries.push({
      name: dirent.name,
      path: fullPath,
      isGitRepo,
    });
  }

  entries.sort((a, b) => {
    if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    parentPath: resolvedParent,
    entries,
  };
}

async function findProjectIdByPath(
  context: PluginHandlerContext,
  targetPath: string,
): Promise<string | null> {
  const normalizedTarget = normalizePath(targetPath);
  const result = await context.paseo.projects.list();
  const projects = result.projects ?? [];
  const matched = projects.find((item) => normalizePath(item.projectRootPath) === normalizedTarget);
  return matched?.projectId ?? null;
}

export async function registerProject(
  { parentPath, targetPath, createIfMissing }: RpcInput<typeof registerProjectRpc>,
  context: PluginHandlerContext,
) {
  const trimmed = targetPath.trim();
  if (!trimmed) {
    throw new Error("Target path cannot be empty.");
  }

  const resolvedParent = normalizePath(parentPath);
  const resolvedTarget =
    trimmed.startsWith("/") || trimmed.startsWith("~/") || trimmed === "~"
      ? normalizePath(trimmed)
      : path.resolve(resolvedParent, trimmed);

  let createdDir = false;
  const exists = await pathExists(resolvedTarget);
  if (!exists) {
    if (!createIfMissing) {
      throw new Error(`Directory does not exist: ${resolvedTarget}`);
    }
    await mkdir(resolvedTarget, { recursive: true });
    createdDir = true;
  } else {
    const info = await stat(resolvedTarget);
    if (!info.isDirectory()) {
      throw new Error(`Path is not a directory: ${resolvedTarget}`);
    }
  }

  const existingId = await findProjectIdByPath(context, resolvedTarget);
  if (existingId) {
    return {
      projectId: existingId,
      rootPath: resolvedTarget,
      createdDir,
    };
  }

  await execCommand("paseo", ["project", "create", resolvedTarget], {
    timeout: 15_000,
  });

  const registeredId = await findProjectIdByPath(context, resolvedTarget);
  return {
    projectId: registeredId,
    rootPath: resolvedTarget,
    createdDir,
  };
}

export async function deleteProject({ projectId }: RpcInput<typeof deleteProjectRpc>) {
  await execCommand("paseo", ["project", "delete", projectId], {
    timeout: 15_000,
  });
  return { projectId };
}

export async function renameProject({ projectId, name }: RpcInput<typeof renameProjectRpc>) {
  const trimmed = name?.trim() ?? "";
  if (trimmed) {
    await execCommand("paseo", ["project", "rename", projectId, trimmed], {
      timeout: 15_000,
    });
  } else {
    await execCommand("paseo", ["project", "rename", projectId, "--reset"], {
      timeout: 15_000,
    });
  }
  return { projectId };
}

export async function openInFileManager({ targetPath }: RpcInput<typeof openInFileManagerRpc>) {
  const resolved = normalizePath(targetPath);
  const info = await stat(resolved);
  if (!info.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolved}`);
  }

  const command =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "explorer"
        : "xdg-open";

  const child = spawnProcess(command, [resolved], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return { opened: true };
}
