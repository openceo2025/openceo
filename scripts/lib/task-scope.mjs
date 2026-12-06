export function matchesAllowedPath(relativePath, allowedPath) {
  const normalized = relativePath.replaceAll("\\", "/");
  if (allowedPath.endsWith("/**")) {
    const prefix = allowedPath.slice(0, -3);
    return normalized === prefix || normalized.startsWith(`${prefix}/`);
  }
  return normalized === allowedPath;
}

export function findOutsideScope(changedPaths, allowedPaths) {
  return changedPaths.filter(
    (changedPath) =>
      !allowedPaths.some((allowedPath) =>
        matchesAllowedPath(changedPath, allowedPath),
      ),
  );
}
