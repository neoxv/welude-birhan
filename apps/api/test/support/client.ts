export interface TestResponse {
  status: number;
  // Tests state what they expect of a body; typing it here would only repeat the contract.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  headers: Headers;
}

/** Makes requests the way one browser does: it keeps cookies between them. */
export class TestClient {
  readonly #url: string;
  readonly #cookies = new Map<string, string>();

  constructor(url: string) {
    this.#url = url;
  }

  get = (path: string, headers?: Record<string, string>) =>
    this.request('GET', path, undefined, headers);
  post = (path: string, body?: unknown) => this.request('POST', path, body);
  put = (path: string, body?: unknown) => this.request('PUT', path, body);
  patch = (path: string, body?: unknown) => this.request('PATCH', path, body);
  delete = (path: string, body?: unknown) => this.request('DELETE', path, body);

  /** A second browser holding the same cookies, for example a copy of a stolen session. */
  copy(): TestClient {
    const copy = new TestClient(this.#url);
    for (const [name, value] of this.#cookies) copy.#cookies.set(name, value);
    return copy;
  }

  async request(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ): Promise<TestResponse> {
    const headers = new Headers(extraHeaders);
    if (this.#cookies.size > 0) {
      headers.set('cookie', [...this.#cookies].map((cookie) => cookie.join('=')).join('; '));
    }
    if (body !== undefined) headers.set('content-type', 'application/json');
    const response = await fetch(new URL(path, this.#url), {
      method,
      headers,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      const [name = '', value = ''] = pair.split('=');
      if (value) this.#cookies.set(name, value);
      else this.#cookies.delete(name);
    }
    return { status: response.status, headers: response.headers, body: await bodyOf(response) };
  }
}

function bodyOf(response: Response): Promise<unknown> {
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return response.json();
  return /^(application\/(pdf|vnd)|text\/csv)/.test(type) ? response.bytes() : response.text();
}
