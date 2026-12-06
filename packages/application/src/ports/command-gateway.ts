import type { Command, CommandResultEnvelope } from "@openceo/contracts";
import type { Principal } from "../authorization.ts";

/**
 * The one way a command enters the Control Plane.
 *
 * A gateway records an intent and returns. It does not run the work: a command
 * that starts a run returns as soon as the run is durably recorded, and
 * everything after that arrives as runtime events (INV-003). That is what keeps
 * retries, timeouts, cancellation, and approval waits out of an HTTP request,
 * where none of them can survive a restart.
 */
export interface CommandSubmission {
  readonly command: Command;
  /** The authenticated identity, not the `actor` claimed in the command. */
  readonly principal: Principal;
}

export interface CommandGateway {
  submit(submission: CommandSubmission): Promise<CommandResultEnvelope>;
}
