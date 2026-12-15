import { access, mkdir, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RpcInput } from "@getpaseo/plugin";
import { execCommand, spawnProcess, type PluginHandlerContext } from "@getpaseo/plugin/server";
import type {
  deleteProjectRpc,
  inspectPathRpc,
  openInFileManagerRpc,
  pickDirectoryRpc,
  registerProjectRpc,
  renameProjectRpc,
} from "../shared/rpc";
import { pickDirectoryNative } from "./directoryPicker";

function expandHomePath(p: string): string {
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(1));
  }
  return p;
}

function normalizePath(p: string): string {
  return path.resolve(expandHomePath(p));
}

/**
 * Resolves a user-supplied subproject path (relative, `~`-prefixed, or absolute) against `parentPath`.
 */
export function resolveTargetPath(parentPath: string, targetPath: string): string {
  const trimmed = targetPath.trim();
  if (!trimmed) {
    throw new Error("Target path cannot be empty.");
  }
  const expanded = expandHomePath(trimmed);
  if (path.isAbsolute(expanded)) {
    return path.resolve(expanded);
  }
  return path.resolve(normalizePath(parentPath), expanded);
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

/**
 * Inspects a subproject target path before registration so the UI can confirm missing directories.
 */
export async function inspectPath(
  { parentPath, targetPath }: RpcInput<typeof inspectPathRpc>,
  context: PluginHandlerContext,
) {
  const resolvedPath = resolveTargetPath(parentPath, targetPath);
  if (!(await pathExists(resolvedPath))) {
    return {
      resolvedPath,
      exists: false,
      isDirectory: false,
      isGitRepo: false,
      alreadyRegisteredProjectId: null,
    };
  }

  const info = await stat(resolvedPath);
  const isDirectory = info.isDirectory();
  const isGitRepo = isDirectory ? await isGitDirectory(resolvedPath) : false;
  const alreadyRegisteredProjectId = isDirectory
    ? await findProjectIdByPath(context, resolvedPath)
    : null;

  return {
    resolvedPath,
    exists: true,
    isDirectory,
    isGitRepo,
    alreadyRegisteredProjectId,
  };
}

/**
 * Opens the native OS directory picker dialog on the daemon host.
 */
export async function pickDirectory({ initialPath, title }: RpcInput<typeof pickDirectoryRpc>) {
  return pickDirectoryNative({ initialPath, title });
}

export async function registerProject(
  { parentPath, targetPath, createIfMissing }: RpcInput<typeof registerProjectRpc>,
  context: PluginHandlerContext,
) {
  const resolvedTarget = resolveTargetPath(parentPath, targetPath);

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
