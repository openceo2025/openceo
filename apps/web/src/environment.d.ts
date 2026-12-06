/**
 * The public environment this app reads, named.
 *
 * Two rules meet here and disagree. The bundler substitutes
 * `process.env.NEXT_PUBLIC_X` textually, so the read has to be a dot access;
 * `noPropertyAccessFromIndexSignature` forbids a dot access on an index
 * signature. Declaring the names turns them into real properties and both
 * rules are satisfied — and the list becomes the one place a reader can see
 * what this bundle is allowed to know.
 *
 * Everything here is compiled into a file every visitor downloads. Nothing
 * secret may be added to it (INV-008). `.env.example` says the same thing
 * where an operator will read it.
 */
declare namespace NodeJS {
  interface ProcessEnv {
    /** Where `/v1/events` is, as an origin or a same-origin path. */
    readonly NEXT_PUBLIC_OPENCEO_EVENTS_ENDPOINT?: string;
    readonly NEXT_PUBLIC_OPENCEO_COMPANY_ID?: string;
    readonly NEXT_PUBLIC_OPENCEO_PROJECT_ID?: string;
    /** Defaults to `run` when absent. */
    readonly NEXT_PUBLIC_OPENCEO_AGGREGATE_TYPE?: string;
    readonly NEXT_PUBLIC_OPENCEO_AGGREGATE_ID?: string;
    /**
     * Development only. The fake authenticator believes this header and
     * refuses to exist in the production profile, so it is a claim rather than
     * a credential. A token must never be put here.
     */
    readonly NEXT_PUBLIC_OPENCEO_DEV_ACTOR?: string;
    /**
     * Which office the page shows. Nothing, or `company`, is the owner's room
     * (ADR 0049). `mind-atlas` overlays the runs of a Mind Atlas bridge on
     * this machine, read-only (ADR 0044). `events` is the written opening, or
     * the Control Plane stream when the settings above are given.
     */
    readonly NEXT_PUBLIC_OPENCEO_SOURCE?: string;
    /**
     * The same-origin path the Mind Atlas proxy is mounted at. Defaults to
     * `/api/mind-atlas`. An absolute URL is refused: the browser cannot read
     * Mind Atlas across origins, and the proxy is the only door (ADR 0044).
     */
    readonly NEXT_PUBLIC_OPENCEO_MIND_ATLAS_ENDPOINT?: string;
    /**
     * Mind Atlas's own screen, where the PC in the owner's room leads.
     * Defaults to `http://127.0.0.1:5173/`; only an address on this machine is
     * accepted (ADR 0049).
     */
    readonly NEXT_PUBLIC_OPENCEO_ATLAS_URL?: string;
  }
}
