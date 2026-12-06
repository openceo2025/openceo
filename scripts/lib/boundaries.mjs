import { builtinModules } from "node:module";
import posix from "node:path/posix";

const BUILTIN_NAMES = new Set(builtinModules);

/**
 * Minimal glob support for the boundary configuration: `*` matches inside one
 * path segment and `**` matches any number of segments, including none. A
 * trailing `/**` therefore also matches the directory itself, so a rule written
 * for `packages/database/**` still applies to the package root.
 */
export function matchesGlob(candidate, pattern) {
  const normalized = candidate.replaceAll("\\", "/");
  const segments = pattern.split("/");
  const parts = [];
  let separatorPending = false;

  segments.forEach((segment, index) => {
    if (segment === "**") {
      if (index === segments.length - 1) {
        // A trailing `**` also matches the directory itself, so a rule written
        // for `packages/database/**` still applies to the package root.
        parts.push(parts.length === 0 ? ".*" : "(?:/.*)?");
      } else {
        // `**/` matches zero or more directories, so it emits its own
        // separator and the next segment must not add another one.
        parts.push(parts.length === 0 ? "(?:[^/]+/)*" : "(?:/[^/]+)*/");
      }
      separatorPending = false;
      return;
    }
    const escaped = segment
      .replaceAll(/[.?+^${}()|[\]\\]/g, "\\$&")
      .replaceAll("*", "[^/]*");
    parts.push(separatorPending ? `/${escaped}` : escaped);
    separatorPending = true;
  });

  return new RegExp(`^${parts.join("")}$`).test(normalized);
}

/**
 * A path can match several layers (`apps/web/**` and `apps/**`). The most
 * specific pattern wins so that a narrower layer cannot be widened by accident.
 */
export function resolveLayer(relativePath, layers) {
  let best = null;
  for (const [name, layer] of Object.entries(layers)) {
    for (const pattern of layer.paths) {
      if (!matchesGlob(relativePath, pattern)) {
        continue;
      }
      const specificity = pattern
        .split("/")
        .filter((segment) => segment !== "**").length;
      if (best === null || specificity > best.specificity) {
        best = { name, layer, specificity };
      }
    }
  }
  return best === null ? null : { name: best.name, layer: best.layer };
}

export function classifySpecifier(specifier) {
  if (specifier.startsWith(".")) {
    return { kind: "relative", name: specifier };
  }
  if (specifier.startsWith("node:")) {
    return { kind: "builtin", name: specifier };
  }
  if (BUILTIN_NAMES.has(specifier)) {
    return { kind: "builtin", name: specifier };
  }
  const parts = specifier.split("/");
  const name = specifier.startsWith("@")
    ? parts.slice(0, 2).join("/")
    : parts[0];
  return { kind: "external", name };
}

function inGroup(packageName, entries) {
  return entries.some((entry) =>
    entry.endsWith("/") ? packageName.startsWith(entry) : packageName === entry,
  );
}

export function validateWorkspacePackages(packages, config) {
  const errors = [];
  const namePattern = new RegExp(config.workspace_package_name_pattern);
  const seenNames = new Map();

  for (const workspacePackage of packages) {
    const { dir, name, owner } = workspacePackage;
    if (typeof name !== "string" || !namePattern.test(name)) {
      errors.push(
        `${dir}/package.json name must match ${config.workspace_package_name_pattern}, received: ${String(name)}`,
      );
    } else if (seenNames.has(name)) {
      errors.push(
        `${dir}/package.json reuses the package name ${name} already declared by ${seenNames.get(name)}.`,
      );
    } else {
      seenNames.set(name, dir);
    }

    if (typeof owner !== "string" || owner.trim() === "") {
      errors.push(
        `${dir}/package.json must declare exactly one owner in "openceo.owner".`,
      );
    }

    if (resolveLayer(dir, config.layers) === null) {
      errors.push(
        `${dir} is not covered by any layer in config/architecture-boundaries.json.`,
      );
    }
  }

  return errors;
}

function isTestFile(relativePath, config) {
  return config.test_files.patterns.some((pattern) =>
    matchesGlob(relativePath, pattern),
  );
}

function checkAbsoluteRules(file, targetDir, targetModule, config) {
  const errors = [];
  for (const rule of config.absolute_rules) {
    if (!matchesGlob(file.path, rule.from)) {
      continue;
    }
    if (targetDir !== null && rule.forbid !== undefined) {
      // An exception is named as a path, not as a package name, so a rule
      // cannot be widened by publishing a package under a different name.
      const excused = (rule.allow ?? []).some((pattern) =>
        matchesGlob(targetDir, pattern),
      );
      if (
        !excused &&
        rule.forbid.some((pattern) => matchesGlob(targetDir, pattern))
      ) {
        errors.push(
          `${file.path} violates ${rule.id}: it must not depend on ${targetDir}. ${rule.reason}`,
        );
      }
    }
    if (targetModule !== null && rule.forbid_modules !== undefined) {
      if (rule.forbid_modules.includes(targetModule)) {
        errors.push(
          `${file.path} violates ${rule.id}: it must not import ${targetModule}. ${rule.reason}`,
        );
      }
    }
  }
  return errors;
}

function checkExternal(file, layerName, layer, specifier, config) {
  const policy = layer.external_dependencies;
  if (policy === undefined) {
    return [];
  }
  if (policy.mode === "allowlist") {
    if (inGroup(specifier.name, policy.allow)) {
      return [];
    }
    return [
      `${file.path} imports the external package ${specifier.name}; layer "${layerName}" allows no external runtime dependency.`,
    ];
  }
  for (const group of policy.deny_groups) {
    if (inGroup(specifier.name, config.external_groups[group])) {
      return [
        `${file.path} imports the external package ${specifier.name}; layer "${layerName}" must not depend on the "${group}" group.`,
      ];
    }
  }
  return [];
}

/**
 * `files` carries already-extracted module specifiers so that this module stays
 * free of file-system and parser concerns and can be unit tested directly.
 */
export function checkImports(files, packages, config) {
  const errors = [];
  const packagesByName = new Map(
    packages.map((workspacePackage) => [
      workspacePackage.name,
      workspacePackage,
    ]),
  );
  const packagesByDir = new Map(
    packages.map((workspacePackage) => [
      workspacePackage.dir,
      workspacePackage,
    ]),
  );

  for (const file of files) {
    const owningPackage = packagesByDir.get(file.packageDir);
    const resolved = resolveLayer(file.path, config.layers);
    if (resolved === null) {
      errors.push(
        `${file.path} is not covered by any layer in config/architecture-boundaries.json.`,
      );
      continue;
    }
    const { name: layerName, layer } = resolved;
    const testFile = isTestFile(file.path, config);

    for (const specifierText of file.specifiers) {
      const specifier = classifySpecifier(specifierText);

      if (specifier.kind === "relative") {
        const target = posix.normalize(
          posix.join(posix.dirname(file.path), specifierText),
        );
        if (!matchesGlob(target, `${file.packageDir}/**`)) {
          errors.push(
            `${file.path} reaches outside its package with ${specifierText}; cross-package imports must use a @openceo/* package name.`,
          );
        }
        continue;
      }

      if (specifier.kind === "builtin") {
        errors.push(...checkAbsoluteRules(file, null, specifier.name, config));
        const allowed = layer.allowed_builtin_modules;
        if (allowed === undefined) {
          continue;
        }
        const permitted = testFile
          ? [...allowed, ...config.test_files.additional_builtin_modules]
          : allowed;
        if (!permitted.includes(specifier.name)) {
          errors.push(
            `${file.path} imports the built-in module ${specifier.name}; layer "${layerName}" does not allow it.`,
          );
        }
        continue;
      }

      const target = packagesByName.get(specifier.name);
      if (target === undefined) {
        if (specifier.name.startsWith("@openceo/")) {
          errors.push(
            `${file.path} imports ${specifier.name}, which is not a workspace package.`,
          );
          continue;
        }
        errors.push(
          ...checkExternal(file, layerName, layer, specifier, config),
        );
        continue;
      }

      errors.push(...checkAbsoluteRules(file, target.dir, null, config));

      const targetLayer = resolveLayer(target.dir, config.layers);
      if (targetLayer !== null && targetLayer.name !== layerName) {
        if (!layer.may_depend_on.includes(targetLayer.name)) {
          errors.push(
            `${file.path} imports ${specifier.name}; layer "${layerName}" may not depend on layer "${targetLayer.name}".`,
          );
        }
      }

      if (
        owningPackage !== undefined &&
        !owningPackage.declaredDependencies.includes(specifier.name)
      ) {
        errors.push(
          `${file.path} imports ${specifier.name}, which ${owningPackage.name} does not declare in dependencies or devDependencies.`,
        );
      }
    }
  }

  return errors;
}
