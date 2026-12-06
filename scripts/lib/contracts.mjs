function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value, required, optional = []) {
  const keys = Object.keys(value);
  const allowed = new Set([...required, ...optional]);
  return {
    missing: required.filter((key) => !(key in value)),
    extra: keys.filter((key) => !allowed.has(key)),
  };
}

function isOpaqueId(value) {
  return (
    typeof value === "string" &&
    value.length >= 8 &&
    value.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
  );
}

function isUtcTimestamp(value) {
  return (
    typeof value === "string" &&
    value.endsWith("Z") &&
    Number.isFinite(Date.parse(value))
  );
}

function pushKeyErrors(errors, label, keyResult) {
  for (const key of keyResult.missing) {
    errors.push(`${label} is missing ${key}.`);
  }
  for (const key of keyResult.extra) {
    errors.push(`${label} has unsupported property ${key}.`);
  }
}

export function validateRuntimeEvent(value) {
  const errors = [];
  if (!isObject(value)) {
    return ["Runtime event must be an object."];
  }
  const required = [
    "schemaVersion",
    "eventId",
    "eventType",
    "aggregateType",
    "aggregateId",
    "sequence",
    "occurredAt",
    "recordedAt",
    "correlationId",
    "causationId",
    "traceId",
    "source",
    "visibility",
    "payload",
  ];
  pushKeyErrors(errors, "Runtime event", exactKeys(value, required));
  if (value.schemaVersion !== 1) {
    errors.push("Runtime event schemaVersion must equal 1.");
  }
  for (const key of [
    "eventId",
    "aggregateId",
    "correlationId",
    "causationId",
  ]) {
    if (!isOpaqueId(value[key])) {
      errors.push(`Runtime event ${key} is not a valid opaque ID.`);
    }
  }
  if (
    typeof value.eventType !== "string" ||
    !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(value.eventType)
  ) {
    errors.push("Runtime event eventType is invalid.");
  }
  if (
    typeof value.aggregateType !== "string" ||
    !/^[a-z][a-z0-9_]*$/.test(value.aggregateType)
  ) {
    errors.push("Runtime event aggregateType is invalid.");
  }
  if (!Number.isInteger(value.sequence) || value.sequence < 1) {
    errors.push("Runtime event sequence must be a positive integer.");
  }
  for (const key of ["occurredAt", "recordedAt"]) {
    if (!isUtcTimestamp(value[key])) {
      errors.push(`Runtime event ${key} must be a UTC date-time.`);
    }
  }
  if (
    typeof value.traceId !== "string" ||
    !/^[0-9a-f]{32}$/.test(value.traceId)
  ) {
    errors.push("Runtime event traceId must be 32 lowercase hex characters.");
  }
  if (
    ![
      "control-api",
      "workflow-worker",
      "agent-runtime",
      "sandbox",
      "publisher",
      "system",
    ].includes(value.source)
  ) {
    errors.push("Runtime event source is invalid.");
  }
  if (!["internal", "user"].includes(value.visibility)) {
    errors.push("Runtime event visibility is invalid.");
  }
  if (!isObject(value.payload)) {
    errors.push("Runtime event payload must be an object.");
  }
  return errors;
}

export function validateCommandEnvelope(value) {
  const errors = [];
  if (!isObject(value)) {
    return ["Command envelope must be an object."];
  }
  const required = [
    "schemaVersion",
    "commandId",
    "commandType",
    "companyId",
    "projectId",
    "requestedAt",
    "correlationId",
    "idempotencyKey",
    "actor",
    "payload",
  ];
  pushKeyErrors(errors, "Command envelope", exactKeys(value, required));
  if (value.schemaVersion !== 1) {
    errors.push("Command envelope schemaVersion must equal 1.");
  }
  for (const key of ["commandId", "companyId", "projectId", "correlationId"]) {
    if (!isOpaqueId(value[key])) {
      errors.push(`Command envelope ${key} is not a valid opaque ID.`);
    }
  }
  if (
    typeof value.commandType !== "string" ||
    !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(value.commandType)
  ) {
    errors.push("Command envelope commandType is invalid.");
  }
  if (!isUtcTimestamp(value.requestedAt)) {
    errors.push("Command envelope requestedAt must be a UTC date-time.");
  }
  if (
    typeof value.idempotencyKey !== "string" ||
    value.idempotencyKey.length < 16 ||
    value.idempotencyKey.length > 200
  ) {
    errors.push("Command envelope idempotencyKey length is invalid.");
  }
  if (!isObject(value.actor)) {
    errors.push("Command envelope actor must be an object.");
  } else {
    pushKeyErrors(
      errors,
      "Command actor",
      exactKeys(value.actor, ["kind", "id"]),
    );
    if (!["human", "agent", "system"].includes(value.actor.kind)) {
      errors.push("Command actor kind is invalid.");
    }
    if (!isOpaqueId(value.actor.id)) {
      errors.push("Command actor id is not a valid opaque ID.");
    }
  }
  if (!isObject(value.payload)) {
    errors.push("Command envelope payload must be an object.");
  }
  return errors;
}
