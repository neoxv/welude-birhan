import { IDLE_SECONDS_HEADER } from '@wbssms/shared/identity';
import { ApiErrorBody } from '@wbssms/shared/errors';
import type { ZodType } from 'zod';
import { idleSeconds, noteActivity, noteReport } from './activity.ts';

/** The API refused a request or could not be reached. Show it with <Failure>. */
export class ApiFailure extends Error {
  /** `<area>.<reason>`, whose text is at `<area>:errors.<reason>` in the translation files. */
  readonly code: string;
  /** Undefined when no answer came. */
  readonly status: number | undefined;
  readonly fields: NonNullable<ApiErrorBody['fields']>;

  constructor(code: string, status?: number, fields: ApiErrorBody['fields'] = []) {
    super(code);
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface Options {
  /** Gives up after so many milliseconds, as if the API could not be reached. */
  within?: number;
}

/**
 * For the options of a query whose request is not a GET, such as a search by a name, which must not
 * be in an address: `...onlyWhenAsked`. Such a request counts as something that the user does, so it
 * must not be sent by itself when the window gets the focus or the connection is back. Otherwise a
 * screen that nobody attends would stay signed in. A test refuses such a query without it.
 */
export const onlyWhenAsked = { refetchOnWindowFocus: false, refetchOnReconnect: false } as const;

/**
 * Makes a request and checks the answer against its contract in packages/shared. The body is sent as
 * JSON, or as a form if it is `FormData` with a file.
 */
export async function request<T>(
  schema: ZodType<T>,
  method: Method,
  path: string,
  body?: unknown,
  options?: Options,
): Promise<T> {
  const response = await send(method, path, body, options);
  // The connection can also be lost in the middle of an answer.
  const answer: unknown = await response.json().catch(() => {
    throw new ApiFailure('app.unreachable');
  });
  return schema.parse(answer);
}

/** For a request whose answer has no body. */
export async function command(method: Method, path: string, body?: unknown): Promise<void> {
  await send(method, path, body);
}

/** For a request whose answer is a file. It ends up among the user's downloads. */
export async function saveFile(method: Method, path: string, body?: unknown): Promise<void> {
  const response = await send(method, path, body);
  const disposition = response.headers.get('content-disposition') ?? '';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await response.blob());
  link.download = /filename="([^"]+)"/.exec(disposition)?.[1] ?? '';
  link.click();
  // The browser has begun to save the file by then, and the memory it takes can be given back.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

async function send(
  method: Method,
  path: string,
  body?: unknown,
  { within }: Options = {},
): Promise<Response> {
  // A change comes from the user even if nothing was touched, such as a card held to the camera.
  if (method !== 'GET') noteActivity();
  noteReport();
  const isForm = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        [IDLE_SECONDS_HEADER]: String(idleSeconds()),
        // The browser adds the type of a form by itself.
        ...(body !== undefined && !isForm && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: isForm ? body : JSON.stringify(body) }),
      ...(within !== undefined && { signal: AbortSignal.timeout(within) }),
    });
  } catch {
    throw new ApiFailure('app.unreachable');
  }
  if (response.ok) return response;
  // These come from the proxy when the API itself is not running.
  if ([502, 503, 504].includes(response.status)) {
    throw new ApiFailure('app.unreachable', response.status);
  }
  const refusal = ApiErrorBody.safeParse(await response.json().catch(() => undefined));
  throw refusal.success
    ? new ApiFailure(refusal.data.code, response.status, refusal.data.fields)
    : new ApiFailure('app.unexpected', response.status);
}
