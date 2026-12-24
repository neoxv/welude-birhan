/** Where a made-up member of staff works: a browser as far as the API can tell, signed in as them. */
export class Desk {
  #cookie = '';

  constructor(
    private readonly url: string,
    private readonly credentials: { username: string; password: string },
  ) {}

  /** Makes a request that must succeed, and gives the answer. */
  async ask<T = void>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.#cookie) await this.#signIn();
    let response = await this.#send(method, path, body);
    // As for anyone else, the session has ended if nothing was done for half an hour.
    if (response.status === 401) {
      await this.#signIn();
      response = await this.#send(method, path, body);
    }
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  async #signIn(): Promise<void> {
    this.#cookie = '';
    const response = await this.#send('POST', '/session', this.credentials);
    if (!response.ok) throw new Error(`${this.credentials.username} could not sign in`);
    this.#cookie = response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ');
  }

  #send(method: string, path: string, body?: unknown): Promise<Response> {
    const isFile = body instanceof FormData;
    return fetch(`${this.url}/api${path}`, {
      method,
      headers: {
        ...(this.#cookie && { cookie: this.#cookie }),
        ...(body !== undefined && !isFile && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: isFile ? body : JSON.stringify(body) }),
    });
  }
}
