/** Node stand-in for the `cloudflare:workers` module (unit tests only). */
export class WorkerEntrypoint {
  constructor(
    readonly ctx?: unknown,
    readonly env?: unknown,
  ) {}
}
