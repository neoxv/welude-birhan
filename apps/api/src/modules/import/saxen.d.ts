/** The part of saxen that is used here. The library has no types of its own. */
declare module 'saxen' {
  type Decode = (text: string) => string;

  export class Parser {
    on(event: 'error', listener: (error: Error) => void): void;
    on(event: 'attention' | 'cdata' | 'closeTag', listener: (text: string) => void): void;
    on(event: 'text', listener: (text: string, decode: Decode) => void): void;
    on(
      event: 'openTag',
      listener: (name: string, attributes: () => Record<string, string>, decode: Decode) => void,
    ): void;
    parse(xml: string): Error | null;
  }
}
