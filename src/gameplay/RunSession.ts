// Per-run statistics (one attempt). Pure TS, reset in place on retry.

export class RunSession {
  elapsed = 0;
  driftTime = 0;
  contacts = 0;

  reset(): void {
    this.elapsed = 0;
    this.driftTime = 0;
    this.contacts = 0;
  }
}
