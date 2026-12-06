/** What the owner is told when the company says no, with its HTTP status. */
export class ServiceRefusal extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "ServiceRefusal";
    this.status = status;
  }
}
