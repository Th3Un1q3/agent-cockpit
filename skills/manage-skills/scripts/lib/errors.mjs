export class ManageError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export function fail(message, exitCode = 1) {
  throw new ManageError(message, exitCode);
}

export function usage(message) {
  throw new ManageError(message, 2);
}
