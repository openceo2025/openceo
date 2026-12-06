/**
 * The office content.
 *
 * Five files, each one thing somebody might want to change: who exists, where
 * they stand, what they say, what the menu offers, and what the catalogue
 * knows. The engine imports this module and holds no content of its own
 * (ADR 0036).
 *
 * They were plain scripts in the prototype these came from, and are modules
 * here. The shape did not change, so the tests that described them still do.
 */
export { CAST } from "./cast.ts";
export { WORLD } from "./world.ts";
export { LINES } from "./lines.ts";
export { CHILD_MENU, COMPANY_MENU, MENU } from "./menu.ts";
export { CATALOGUE } from "./catalogue.ts";
